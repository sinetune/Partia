import {type Group,type Op,clamp,dbToGain,TAU} from './model'
import {type Step,type Feed,type Unit,unitLfo,output} from './grid'
import {lfoVal,Q} from './math'
import {streamId} from './random'
import {phaseAfter,phaserGain,type Phaser} from './processors'
import {NoiseBank} from './noise'
import {FilterState,TimeState} from './effects'
import type {WaveBank} from './wave-read'

/** Per-voice scratch and history for an individual unit. Allocated at graph boundaries only. */
export class Cell {
 phase:Float64Array;phaseAdj:Float64Array;freq:Float64Array;amp:Float64Array
 panL:Float64Array;panR:Float64Array
 left:Float32Array;right:Float32Array
 gain:Float64Array
 high=false;timer=0;start=0
 env=0;release=0;clock=0;cv=0;lastL=0;lastR=0;frame=0;amount=0
 noise?:NoiseBank
 filter?:FilterState;line?:TimeState
 // One small control-rate snapshot, read only for the node under observation.
 settings?:Float32Array
 tone:boolean;bins:number
 // Relative row weights for the unit-wave tap, independent of envelopes.
 weights:Float64Array
 cycleRoot=0;cycleGain=0;cycleFull=false;covered:Uint16Array
 framePos=0;depth=0;warp=0;waveReady=false
 lastBank?:WaveBank
 waveDC?:Float64Array
 readonly lfoStream:number
 lfoSeed=0;gateCount=0
 constructor(u:Unit,count:number,group='',rows=1){
  this.lfoStream=u.kind==='lfo'?streamId(group,u.id):0
  const osc=u.kind==='osc'||u.kind==='tone'
  this.covered=new Uint16Array(u.kind==='osc'?u.unison?.count??1:0)
  this.tone=u.kind==='tone'
  if(this.tone)this.waveDC=new Float64Array(u.unison?.count??1)
  this.bins=u.kind==='tone'?1:osc||output(u.kind)==='partial'?count*rows:0
  this.weights=new Float64Array(output(u.kind)==='partial'?rows:0)
  if(this.weights.length)this.weights[0]=1
  const n=this.bins*(osc?u.unison?.count??1:1)
  this.phase=new Float64Array(n);this.phaseAdj=new Float64Array(osc?n:0)
  this.freq=new Float64Array(n);this.amp=new Float64Array(n)
  this.panL=new Float64Array(n);this.panR=new Float64Array(osc?n:0)
  this.gain=new Float64Array(osc?0:n)
  const len=output(u.kind)==='audio'||u.kind==='out'?Q:0
  this.left=new Float32Array(len);this.right=new Float32Array(len)
  if(u.kind==='residue')this.noise=new NoiseBank()
  if(u.kind==='svf'||u.kind==='eq')this.filter=new FilterState()
  if(u.kind==='phaser'||u.kind==='chord'||this.filter||osc)this.settings=new Float32Array(5)
  if(u.kind==='chorus'||u.kind==='delay')this.line=new TimeState()
 }
 reset(id:number){
  this.lfoSeed=this.gateCount=0
  this.weights.fill(0);if(this.weights.length)this.weights[0]=1
  this.phase.fill(0);this.phaseAdj.fill(0);this.freq.fill(0);this.amp.fill(0)
  this.panL.fill(0);this.panR.fill(0);this.gain.fill(0)
  this.high=false;this.timer=this.start=0
  this.cycleRoot=this.cycleGain=0;this.cycleFull=false;this.covered.fill(0)
  this.framePos=this.depth=this.warp=0;this.waveReady=false;this.lastBank=undefined
  this.waveDC?.fill(0)
  this.env=this.release=this.clock=this.cv=this.lastL=this.lastR=this.frame=this.amount=0
  this.noise?.clear(id)
  this.filter?.reset();this.line?.reset()
  this.settings?.fill(0)
 }
 adopt(old:Cell,ids:number[],prev:number[]){
  this.lfoSeed=old.lfoSeed;this.gateCount=old.gateCount
  this.cycleRoot=-1
  this.high=old.high;this.timer=old.timer;this.start=old.start
  this.env=old.env;this.release=old.release;this.clock=old.clock;this.cv=old.cv
  this.lastL=old.lastL;this.lastR=old.lastR
  if(this.waveDC&&old.waveDC)this.waveDC.set(old.waveDC.subarray(0,this.waveDC.length))
  if(old.filter)this.filter?.adopt(old.filter)
  if(old.line)this.line?.adopt(old.line)
  if(!this.phaseAdj.length)return
  for(let i=0;i<this.freq.length;i++){
   const bin=i%this.bins,copy=Math.floor(i/this.bins)
   const source=this.tone?0:prev.indexOf(ids[bin%ids.length])
   if(source<0)continue
   const slot=this.tone?0:source+Math.floor(bin/ids.length)*prev.length
   if(slot>=old.bins)continue
   const j=slot+copy*old.bins
   if(j>=old.freq.length)continue
   this.phase[i]=old.phase[j];this.phaseAdj[i]=old.phaseAdj[j]
   this.freq[i]=old.freq[j];this.amp[i]=old.amp[j]
   this.panL[i]=old.panL[j];this.panR[i]=old.panR[j]
  }
 }
}
export function cv(feeds:Feed[]|undefined,cells:Cell[],steps:Step[],g:Group,rank=0,fallback=0){
 if(!feeds)return fallback
 let sum=0
 for(let i=0;i<feeds.length;i++){
  const {src,depth}=feeds[i],n=steps[src].u,c=cells[src]
  if(!n.on)continue
  if(n.kind==='lfo'&&rank){
   const l=unitLfo(g,n)
   sum+=depth*(l.step?lfoVal(l,c.clock+l.phase/360-rank*l.step/360,c.lfoSeed):c.cv)
  }else sum+=depth*c.cv
 }
 return sum
}
export function partialOp(c:Cell,i:number,op:Op,v:number,root:number,age:number,id:number){
 const freq=c.freq[i]
 switch(op.kind){
  case 'gain':c.amp[i]*=dbToGain(v);break
  case 'low':if(freq>v)c.amp[i]=0;break
  case 'high':if(freq<v)c.amp[i]=0;break
  case 'ratio':c.freq[i]*=v;break
  case 'shift':c.freq[i]+=v;break
  case 'prism':c.freq[i]*=2**(v*.004*Math.log2(Math.max(1,freq/root))**1.34);break
  case 'comb':c.amp[i]*=.04+.96*(.5+.5*Math.cos(TAU*freq/v))**2;break
  case 'tilt':c.amp[i]*=dbToGain(clamp(v*Math.log2(Math.max(1,freq/root)),-80,36));break
  case 'limit':c.amp[i]=Math.min(c.amp[i],dbToGain(v));break
  case 'pluck':c.amp[i]*=Math.exp(-.000011*v*Math.max(0,freq-root)*age);break
  case 'spread':c.panL[i]+=(id%2?1:-1)*v/100*clamp((freq/root-1)*.1);break
 }
}
/** A single moving mask for the whole spectrum, evaluated at this node's input. */
export function sweep(c:Cell,fx:Phaser,s:Step,cells:Cell[],steps:Step[],g:Group,ids:number[],dt:number){
 const {inputs}=s
 const speed=fx.paused?0:clamp(fx.speed+cv(inputs.speed,cells,steps,g),-20,20)*(fx.reverse?-1:1)
 c.clock=phaseAfter(c.clock,speed,dt)
 if(!s.u.on)return
 const wet=clamp(fx.wet+cv(inputs.wet,cells,steps,g))
 const width=clamp(fx.width+cv(inputs.width,cells,steps,g),.01,1)
 const phase=c.clock+fx.offset+cv(inputs.offset,cells,steps,g)
 const spacing=fx[fx.scale]*2**clamp(cv(inputs.spacing,cells,steps,g),-10,10)
 const view=c.settings!
 view[0]=phase-Math.floor(phase);view[1]=width;view[2]=wet;view[3]=spacing;view[4]=speed
 if(!wet)return
 for(let i=0;i<c.bins;i++){
  c.amp[i]*=phaserGain(fx.scale,ids[i%ids.length],c.freq[i],spacing,phase,width,wet)
 }
}
export function sumAudio(c:Cell,feeds:Feed[]|undefined,cells:Cell[],count:number){
 c.left.fill(0);c.right.fill(0)
 if(!feeds)return
 for(let i=0;i<feeds.length;i++){
  const {src,depth}=feeds[i],s=cells[src]
  for(let j=0;j<count;j++){
   c.left[j]+=s.left[j]*depth;c.right[j]+=s.right[j]*depth
  }
 }
}
export function audioEffect(c:Cell,s:Step,cells:Cell[],steps:Step[],g:Group,count:number,rate:number){
 const {u,inputs}=s
 sumAudio(c,inputs.audio,cells,count)
 if(!u.on){c.filter?.reset();c.line?.reset();return}
 const fx=u.fx
 if(fx){
  const wet='wet' in fx?fx.wet+cv(inputs.wet,cells,steps,g):0
  if(fx.kind==='svf'||fx.kind==='eq'){
   const f=clamp(fx.cutoff*2**cv(inputs.cutoff,cells,steps,g),20,Math.min(20000,rate*.475))
   const q=clamp(fx.q+cv(inputs.resonance,cells,steps,g),.5,16)
   const amount=fx.kind==='eq'?clamp(fx.boost+cv(inputs.boost,cells,steps,g),-18,18):clamp(wet)
   const view=c.settings!
   view[0]=f;view[1]=q;view[2]=amount
   c.filter!.process(c.left,c.right,count,rate,fx,f,q,amount)
  }else if(fx.kind==='chorus'){
   c.line!.process(c.left,c.right,count,rate,fx,fx.rate+cv(inputs.rate,cells,steps,g),
    fx.depth+cv(inputs.depth,cells,steps,g),fx.spread+cv(inputs.spread,cells,steps,g),wet)
  }else if(fx.kind==='delay'){
   c.line!.process(c.left,c.right,count,rate,fx,fx.time+cv(inputs.time,cells,steps,g),
    fx.feedback+cv(inputs.feedback,cells,steps,g),fx.damping*2**cv(inputs.damping,cells,steps,g),wet,!!inputs.time)
  }
  return
 }
 const amount=cv(inputs.amount,cells,steps,g)
 if(u.kind==='filter'){
  const alpha=1-Math.exp(-TAU*clamp(u.value*2**(amount*8),10,rate*.48)/rate)
  for(let i=0;i<count;i++){
   c.lastL+=alpha*(c.left[i]-c.lastL);c.lastR+=alpha*(c.right[i]-c.lastR)
   c.left[i]=c.lastL;c.right[i]=c.lastR
  }
 }else if(u.kind==='drive'){
  const k=clamp(u.value+amount*15,.1,32)
  for(let i=0;i<count;i++){c.left[i]=Math.tanh(c.left[i]*k);c.right[i]=Math.tanh(c.right[i]*k)}
 }else{
  const v=clamp(cv(inputs.amp,cells,steps,g,0,1),-4,4)*dbToGain(clamp(u.trim+cv(inputs.gain,cells,steps,g),-96,24))
  const pan=clamp(u.pan+cv(inputs.pan,cells,steps,g),-1,1)
  const gl=v*Math.sqrt(1-Math.max(0,pan)),gr=v*Math.sqrt(1+Math.min(0,pan))
  const dl=(gl-c.lastL)/count,dr=(gr-c.lastR)/count
  for(let i=0;i<count;i++){
   c.left[i]=clamp(c.left[i]*(c.lastL+=dl),-128,128)
   c.right[i]=clamp(c.right[i]*(c.lastR+=dr),-128,128)
  }
 }
}

/** Mono audio-rate modulation is shared across the receiving bank for this block. */
export function modBus(dest:Float32Array,input:Feed[]|undefined,cells:Cell[],count:number,ring=false){
 if(!input)return false
 dest.fill(ring?1:0)
 for(let i=0;i<input.length;i++){
  const feed=input[i],src=cells[feed.src]
  const mix=clamp(feed.depth,0,1)
  for(let k=0;k<count;k++){
   const a=(src.left[k]+src.right[k])*.5
   if(ring)dest[k]*=1-mix+a*mix
   else dest[k]+=a*feed.depth
  }
 }
 return true
}
