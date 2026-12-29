import {TAU,clamp,type LFO,type Env} from './model'
import {freshSeed,noise} from './random'
export const Q=128
const table=new Float32Array(16385)
for(let j=0;j<=16384;j++)table[j]=Math.sin(TAU*j/16384)
export function sine(x:number){
 const v=(x-Math.floor(x))*16384,i=v|0
 return table[i]+(v-i)*(table[i+1]-table[i])
}
export function smooth(x:number){const t=clamp(x);return t*t*(3-2*t)}
export function harmonicGuard(f:number,rate:number){
 if(f<=8||f>=rate*.495)return 0
 return smooth((f-8)/10)*smooth((rate*.495-f)/(rate*.065))
}
export function mixFreq(a:number,b:number,t:number){return b<=0||t<=0?a:t>=1?b:a*Math.pow(b/a,t)}
export function mixAmp(a:number,b:number,t:number){return Math.sqrt((1-t)*a*a+t*b*b)}
export function curveSegment(xs:number[],x:number){
 let a=0,b=xs.length-1
 while(b-a>1){const m=(a+b)>>1;if(xs[m]<=x)a=m;else b=m}
 return a
}
export function curveValue(o:LFO,x:number){
 const n=o.points.length-1,xs=o.positions,i=xs?curveSegment(xs,x):Math.min(n-1,x*n|0)
 const f=xs?(x-xs[i])/(xs[i+1]-xs[i]):x*n-i
 const bend=o.bends?.[i]??0
 const t=bend>0?f**(1+7*bend):bend<0?1-(1-f)**(1-7*bend):f
 return o.points[i]+(o.points[i+1]-o.points[i])*t
}
const previewSeed=freshSeed()
export function lfoVal(o:LFO,time:number,seed=previewSeed){
 const x=o.once?clamp(time):time-Math.floor(time)
 switch(o.shape){
  case 'sine':return sine(x)
  case 'triangle':return 4*Math.abs(x-Math.floor(x+.25)-.25)-1
  case 'rise':return x*2-1
  case 'fall':return 1-2*x
  case 'square':return x<.5?1:-1
  case 'random':{
   const index=o.once?0:Math.floor(time),a=noise(seed,index),width=o.smoothing??0
   // Keep the existing anchors and the timing of every trigger. Only the
   // last "width" part of the cycle moves, with zero slope at both ends.
   if(o.once||width===0||x<=1-width)return a
   return a+(noise(seed,index+1)-a)*smooth((x-(1-width))/width)
  }
  case 'curve':return curveValue(o,x)
 }
}
export function envelope(e:Env,t:number){
 const a=Math.max(.003,e.a)
 if(t<a)return t/a
 const k=clamp((t-a)/Math.max(.003,e.d))
 return e.s+(1-e.s)*(1-k)**2
}
export function released(e:Env,age:number,amp:number){return amp*(1-clamp(age/Math.max(e.r,.007)))**2}
export function softLimit(x:number){
 if(!Number.isFinite(x))return 0
 if(Math.abs(x)<=.86)return x
 return Math.sign(x)*(.86+.125*Math.tanh((Math.abs(x)-.86)/.125))
}
/** Symmetric, Blackman-windowed lowpass for optional fixed 2x or 4x rendering. */
export class Decimator{
 coef:Float64Array;left:Float64Array;right:Float64Array;index=0;factor:number
 constructor(factor:number){
  this.factor=factor
  const n=32*factor+1,h=n>>1,c=.445/factor
  this.coef=new Float64Array(n);this.left=new Float64Array(n);this.right=new Float64Array(n)
  let sum=0
  for(let i=0;i<n;i++){
   const d=i-h
   const v=(d===0?2*c:Math.sin(TAU*d*c)/(Math.PI*d))*(.42-.5*Math.cos(TAU*i/(n-1))+.08*Math.cos(2*TAU*i/(n-1)))
   this.coef[i]=v;sum+=v
  }
  for(let i=0;i<n;i++)this.coef[i]/=sum
 }
 down(L:Float32Array,R:Float32Array,count:number,l:Float32Array,r:Float32Array,off:number){
  const {left,right,coef,factor}=this,n=coef.length
  let p=this.index
  for(let j=0;j<count;j++){
   for(let k=0;k<factor;k++){
    left[p]=L[j*factor+k];right[p]=R[j*factor+k]
    if(++p===n)p=0
   }
   let a=0,b=0,t=p
   for(let k=0;k<n;k++){a+=left[t]*coef[k];b+=right[t]*coef[k];if(++t===n)t=0}
   l[j+off]=a;r[j+off]=b
  }
  this.index=p
 }
}
