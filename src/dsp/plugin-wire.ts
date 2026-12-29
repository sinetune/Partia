// A snapshot contains both the fully editable patch and the existing compiler's
// ordered graph. No UI, browser runtime or analysis is required to play it.
import {compile,type Incoming,type Plan} from './graph'
import {OPS,type Bank,type Clip,type Patch} from './model'
import {validate,needsPTA9} from './file'
import {extendedUnison} from './unison'
import {encodeFloats,floats} from './float-io'
export {encodeFloats} from './float-io'

export const hostKeys=['morph','macro','level','position','speed','noise'] as const
export type HostKey=typeof hostKeys[number]
export function material(clip:Clip,b:Bank){
 return {clip:{...clip,pcm:encodeFloats(clip.pcm)},bank:{...b,freq:encodeFloats(b.freq),amp:encodeFloats(b.amp),noise:encodeFloats(b.noise)}}
}
export function unpackMaterial(m:ReturnType<typeof material>){
 const {clip,bank}=m
 return {clip:{...clip,pcm:floats(clip.pcm)},bank:{...bank,freq:floats(bank.freq),amp:floats(bank.amp),noise:floats(bank.noise)}}
}
/** Live editor messages can refer to the previous upload. Project snapshots
 * always carry complete tables, even when the editor isn't present. */
export class TableUploads {
 private next=1
 private sent=new Map<Float32Array,number>()
 begin(){
  const previous=this.sent,now=this.sent=new Map<Float32Array,number>()
  return (data:Float32Array)=>{
   const prior=previous.get(data)
   const id=prior??this.next++
   now.set(data,id)
   return {id,data:prior?undefined:encodeFloats(data)}
  }
 }
 reset(){this.sent.clear()}
}
export function program(p:Patch,factory:number,prepared?:Plan,uploads?:TableUploads){
 // The editor already compiled this exact patch with sparse routes. Avoid
 // rebuilding the graph, matrix and Unison tables for every drag event.
 const plan=prepared?.patch===p&&!prepared.layers.some(l=>l.sends.some(s=>s.matrix?.dense))
  ?prepared:compile(validate(p),48000,false)
 const upload=uploads?.begin()
 const input=(l:Incoming)=>{
  const m=l.matrix
  return {route:p.routes.indexOf(l.r),src:l.src,control:l.controlIndex??-1,
   matrix:m&&{shared:m.shared,rows:Array.from(m.rows),cols:Array.from(m.columns),weights:Array.from(m.weights)}}
 }
 return {format:needsPTA9(p)?2:1,factory,patch:p,signature:plan.signature,layers:plan.layers.map(l=>({
  group:p.groups.indexOf(l.g),ids:l.ids,slots:l.slots,ranks:l.ranks,inherited:l.inherited,source:l.source,tapped:l.tapped,
  sends:l.sends.map(input),mods:l.mods.map(input),audio:l.audio.map(input),
  bus:l.program.bus,tap:l.program.tap,control:l.program.control,primaryLfo:l.program.primaryLfo,
  // Store editable source only once, in patch. The host can restore processed
  // lookup tables without opening the editor or doing FFTs in its callback.
  steps:l.program.steps.map(({stack,cycles,waveBank,...s})=>{
   if(s.op)return {...s,lo:OPS[s.op.kind].min,hi:OPS[s.op.kind].max}
   if(!stack)return s
   return {...s,u:s.u.wave?{...s.u,wave:{...s.u.wave,asset:undefined}}:s.u,
    unisonPlan:s.u.unison&&extendedUnison(s.u.unison)?{voices:stack.voices,norm:stack.norm}:undefined,
    cycles:cycles&&{...cycles,data:encodeFloats(cycles.data)},
    waveBank:waveBank&&{...waveBank,...(upload?upload(waveBank.data):{data:encodeFloats(waveBank.data)})}}
  }),
 }))}
}
export function snapshot(p:Patch,factory:number,c:Clip,b:Bank){
 return {...program(p,factory),material:material(c,b)}
}
export type Snapshot=ReturnType<typeof snapshot>
