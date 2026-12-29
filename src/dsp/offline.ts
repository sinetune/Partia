import {Engine} from './engine'
import {compile} from './graph'
import {Q} from './math'
import type {Patch,Bank} from './model'
export function renderOffline(p:Patch,b:Bank|null,fs:number,midi:number,hold:number,tail=true,simd?:WebAssembly.Module,report?:(v:number)=>void){
 const plan=compile(p,fs,!!simd)
 const engine=new Engine(plan,b,fs,simd,true)
 const release=tail?plan.release+.03:0
 const minimum=Math.ceil((hold+release)*fs),off=Math.round(hold*fs)
 const drain=tail&&plan.hasTail
 let length=minimum,L=new Float32Array(length),R=new Float32Array(length)
 const grow=(prev:Float32Array,size:number)=>{
  const out=new Float32Array(Math.max(size,Math.ceil(prev.length*1.5)))
  out.set(prev);return out
 }
 const l=new Float32Array(Q),r=new Float32Array(Q)
 engine.noteOn(1,midi,.86)
 for(let start=0;start<length;start+=Q){
  if(start>=off&&start-Q<off)engine.noteOff(1)
  engine.render(l,r)
  // Use the live voice's end condition. A fixed release estimate would clip
  // feedback, serial delays or a high-Q filter in a downstream group.
  if(drain&&engine.count){
   length=Math.max(minimum,start+Q+Math.ceil(fs*.015))
   if(length>L.length){L=grow(L,length);R=grow(R,length)}
  }
  const count=Math.min(Q,length-start)
  L.set(count===Q?l:l.subarray(0,count),start)
  R.set(count===Q?r:r.subarray(0,count),start)
  if(report&&start%(Q*96)===0)report(drain?start/(start+Math.max(minimum-start,fs*.25)):start/length)
 }
 for(let k=0;k<Math.min(length,fs*.012);k++){const g=k/(fs*.012);L[length-k-1]*=g;R[length-k-1]*=g}
 return {L:L.subarray(0,length),R:R.subarray(0,length)}
}
