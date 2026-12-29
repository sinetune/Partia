import {clamp,TAU} from './model'
import {sine} from './math'
import type {Filter,Equalizer,Chorus,Delay} from './processors'

// Stop retaining a released note once its last audible state has decayed.
// The delay uses the last *write*, so a silent gap before a repeat is protected.
const floor=1e-5
type Shape=Filter|Equalizer
class Coefficients{
 g=0;k=0;dry=0;band=0;low=0
 // Trapezoidal state-variable filter. See A. Simper, Cytomic, 2013.
 // https://cytomic.com/files/dsp/SvfLinearTrapOptimised2.pdf
 set(fx:Shape,rate:number,hz:number,q:number,amount:number){
  let g=Math.tan(Math.PI*clamp(hz,20,Math.min(20000,.475*rate))/rate)
  let k=1/clamp(q,.5,16),dry=1,band=0,low=0
  if(fx.kind==='svf'){
   const wet=clamp(amount)
   switch(fx.mode){
    case 'low':dry=1-wet;low=wet;break
    case 'high':band=-k*wet;low=-wet;break
    case 'band':dry=1-wet;band=k*wet;break
    case 'notch':band=-k*wet;break
   }
  }else{
   const a=10**(clamp(amount,-18,18)/40)
   switch(fx.mode){
    case 'bell':k/=a;band=k*(a*a-1);break
    case 'lowShelf':g/=Math.sqrt(a);band=k*(a-1);low=a*a-1;break
    case 'highShelf':g*=Math.sqrt(a);dry=a*a;band=k*a*(1-a);low=1-dry;break
   }
  }
  this.g=g;this.k=k;this.dry=dry;this.band=band;this.low=low
 }
}

/** Small-signal amplitude of the same filter at a given frequency. */
export function response(fx:Shape,rate:number){
 const coeff=new Coefficients()
 coeff.set(fx,rate,fx.cutoff,fx.q,fx.kind==='svf'?fx.wet:fx.boost)
 const {g,k,dry,band,low}=coeff
 return (frequency:number)=>{
  const x=Math.tan(Math.PI*frequency/rate)/g,re=1-x*x,im=k*x
  return Math.hypot(dry*re+low,dry*im+band*x)/Math.hypot(re,im)
 }
}

export class FilterState{
 private from=new Coefficients()
 private to=new Coefficients()
 private l1=0;private l2=0;private r1=0;private r2=0
 ringing=false
 reset(){
  this.l1=this.l2=this.r1=this.r2=this.from.g=0
  this.ringing=false
 }
 adopt(old:FilterState){
  this.l1=old.l1;this.l2=old.l2;this.r1=old.r1;this.r2=old.r2
  Object.assign(this.from,old.from);this.ringing=old.ringing
 }
 process(L:Float32Array,R:Float32Array,n:number,rate:number,fx:Shape,hz:number,q:number,amount:number){
  const a=this.from,b=this.to
  b.set(fx,rate,hz,q,amount)
  let {g,k,dry,band,low}=a.g?a:b
  const dg=(b.g-g)/n,dk=(b.k-k)/n,dd=(b.dry-dry)/n,db=(b.band-band)/n,dl=(b.low-low)/n
  let {l1,l2,r1,r2}=this
  for(let i=0;i<n;i++){
   g+=dg;k+=dk;dry+=dd;band+=db;low+=dl
   const inv=1/(1+g*(g+k))
   const lb=(l1+g*(L[i]-l2))*inv,rb=(r1+g*(R[i]-r2))*inv
   const ll=l2+g*lb,rl=r2+g*rb
   l1=2*lb-l1;l2=2*ll-l2;r1=2*rb-r1;r2=2*rl-r2
   L[i]=dry*L[i]+band*lb+low*ll
   R[i]=dry*R[i]+band*rb+low*rl
  }
  this.from=b;this.to=a
  this.l1=l1;this.l2=l2;this.r1=r1;this.r2=r2
  this.ringing=(b.band!==0||b.low!==0)&&Math.max(Math.abs(l1),Math.abs(l2),Math.abs(r1),Math.abs(r2))>floor
 }
}

export function lineFrames(kind:'delay'|'chorus',rate:number){
 return Math.ceil((kind==='delay'?1:.023)*rate)+2
}
// Read a fractional age behind the next write. The extra frames protect interpolation.
function tap(buffer:Float32Array,pos:number,age:number){
 let at=pos-age
 if(at<0)at+=buffer.length
 const i=Math.floor(at),j=i+1===buffer.length?0:i+1
 return buffer[i]+(buffer[j]-buffer[i])*(at-i)
}
export class TimeState{
 private left=new Float32Array(0);private right=new Float32Array(0)
 private rate=0;private pos=0;private remaining=0
 private phase=0;private loL=0;private loR=0
 private a=0;private b=0;private c=0;private wet=0;private ready=false
 private targetTime=0
 get ringing(){return this.remaining>0}
 reset(){
  if(!this.ready)return
  this.left.fill(0);this.right.fill(0)
  this.phase=this.loL=this.loR=this.pos=this.remaining=this.targetTime=0
  this.ready=false
 }
 adopt(old:TimeState){
  if(!old.ready)return
  Object.assign(this,old)
  // The old graph keeps rendering for the crossfade. Never share a write cursor.
  this.left=old.left.slice();this.right=old.right.slice()
 }
 private prepare(kind:'delay'|'chorus',rate:number){
  const len=lineFrames(kind,rate),left=new Float32Array(len),right=new Float32Array(len)
  if(this.ready){
   // Keep delay time in seconds when a live oversampling edit changes the DSP rate.
   const ratio=this.rate/rate
   for(let age=1;age*ratio<this.left.length-1&&age<len;age++){
    left[len-age]=tap(this.left,this.pos,Math.max(1,age*ratio))
    right[len-age]=tap(this.right,this.pos,Math.max(1,age*ratio))
   }
   this.remaining=Math.ceil(this.remaining/ratio)
  }
  this.left=left;this.right=right;this.rate=rate;this.pos=0
 }
 process(L:Float32Array,R:Float32Array,n:number,rate:number,fx:Chorus|Delay,
         first:number,second:number,third:number,mix:number,movingTime=false){
  const echo=fx.kind==='delay',ping=echo&&fx.pingPong
  if(rate!==this.rate)this.prepare(fx.kind,rate)
  // Delay: time (ms), feedback, feedback low-pass. Chorus: rate, depth (ms), stereo phase.
  const goalA=echo?clamp(first,1,1000):clamp(first,0,10)
  const goalB=echo?clamp(second,0,.84):clamp(second,0,10)
  const goalC=echo?1-Math.exp(-TAU*clamp(third,200,Math.min(20000,rate*.475))/rate):clamp(third)
  const goalWet=clamp(mix)
  if(!this.ready){this.a=goalA;this.b=goalB;this.c=goalC;this.wet=goalWet;this.ready=true}
  let {pos,phase,a,b,c,wet,loL,loR,remaining}=this
  const {left,right}=this,ms=rate*.001
  const da=(goalA-a)/n,db=(goalB-b)/n,dc=(goalC-c)/n,dw=(goalWet-wet)/n
  const slew=1-Math.exp(-1/(rate*.018))
  const horizon=echo&&!movingTime?Math.ceil(Math.max(a,goalA)*ms)+2:left.length
  // A longer setting can postpone a repeat already in flight. Extend once per
  // edit, not every block while the smoothed read head catches up.
  if(echo&&!movingTime&&remaining>0&&goalA>this.targetTime)remaining=Math.max(remaining,horizon)
  this.targetTime=goalA
  for(let i=0;i<n;i++){
   a+=echo?(goalA-a)*slew:da;b+=db;c+=dc;wet+=dw
   const dl=echo?a:12+b*sine(phase),dr=echo?a:12+b*sine(phase+c)
   const l=tap(left,pos,ms*dl),r=tap(right,pos,ms*dr)
   let x=L[i],y=R[i]
   if(echo){
    loL+=c*(l-loL);loR+=c*(r-loR)
    if(ping){x=(x+y)*.5+loR*b;y=loL*b}
    else{x+=loL*b;y+=loR*b}
   }else{
    phase+=a/rate;phase-=Math.floor(phase)
   }
   // Bound feedback locally, including extreme series/parallel routing gains.
   left[pos]=clamp(x,-128,128);right[pos]=clamp(y,-128,128)
   if(++pos===left.length)pos=0
   if(Math.abs(x)>floor||Math.abs(y)>floor)remaining=horizon
   else if(remaining>0)remaining--
   L[i]+=wet*(l-L[i]);R[i]+=wet*(r-R[i])
  }
  this.pos=pos;this.phase=phase;this.loL=loL;this.loR=loR;this.remaining=remaining
  this.a=echo?a:goalA;this.b=goalB;this.c=goalC;this.wet=goalWet
 }
}
