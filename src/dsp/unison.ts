import {dbToGain} from './model'

export const unisonModes=['classic','blurred','uniform','random','hz'] as const
export type UnisonMode=typeof unisonModes[number]
/** A missing field follows the selected distribution. Pitch in cents and Hz
 * has separate overrides, so a change of units never reinterprets a value. */
export interface VoiceEdit {cents?:number;hz?:number;pan?:number;phase?:number;gain?:number}
export interface Unison {
 count:number;detune:number;width:number;phase:number
 mode?:UnisonMode;hz?:number;seed?:number;voices?:VoiceEdit[]
}
export const defaultUnison:Unison={count:1,detune:12,width:.8,phase:.6}
export const defaultHz=3,defaultSeed=173
export const extendedUnison=(u:Unison)=>!!(u.mode&&u.mode!=='classic'||u.hz!==undefined||u.seed!==undefined||u.voices!==undefined)
const wrap=(x:number)=>x-Math.floor(x)
// Stable over re-trigger, transport, preset recall and worker assignment.
// This is a distribution generator. No PRNG runs in the rendering loop.
function noise(seed:number,index:number){
 let x=(seed+Math.imul(index+1,0x9e3779b9))>>>0
 x=Math.imul(x^(x>>>16),0x7feb352d)
 x=Math.imul(x^(x>>>15),0x846ca68b)
 return ((x^(x>>>16))>>>0)/2147483648-1
}
export interface UnisonVoice {
 cents:number;hz:number;pan:number;gain:number;phase:number
 scatter:number;blur:number;seed:number
}
/** This compact recipe is also the native wire representation. The legacy
 * Classic layout retains its original partial-slot phase for old sounds. */
export function distribute(u:Unison){
 const count=u.count,mode=u.mode??'classic',seed=u.seed??defaultSeed
 const voices:UnisonVoice[]=[]
 for(let k=0;k<count;k++){
  if(count===1){
   voices.push({cents:0,hz:0,pan:0,gain:0,phase:0,scatter:0,blur:0,seed:0})
   break
  }
  const pos=2*k/(count-1)-1,v=u.voices?.[k]
  let pitch=pos,stereo=pos,phase=0,scatter=k?u.phase:0,blur=0
  if(mode==='uniform'){
   // Equal pitch intervals, interleaved across the stereo field. Each
   // subvoice starts at a different, evenly spaced point in the cycle.
   stereo=2*(k%2?count-1-(k>>1):k>>1)/(count-1)-1
   phase=(k/count-Math.round(k/count))*u.phase
   scatter=0
  }else if(mode==='blurred'){
   pitch=pos*.7
   blur=.3*u.detune
   scatter=u.phase
  }else if(mode==='random'){
   // One draw per pitch stratum, independent pan and phase.
   pitch=(2*k+1+noise(seed,k*3))/count-1
   stereo=noise(seed,k*3+1)
   phase=noise(seed,k*3+2)*u.phase*.5
   scatter=0
  }
  voices.push({
   cents:mode==='hz'?0:v?.cents??pitch*u.detune,
   hz:mode==='hz'?v?.hz??pos*(u.hz??defaultHz):0,
   pan:v?.pan??stereo*u.width,gain:v?.gain??0,
   phase:v?.phase===undefined?phase:v.phase/360,
   scatter:v?.phase===undefined?scatter:0,
   blur:v?.cents===undefined?blur:0,seed:seed+8192*k
  })
 }
 let distance=mode==='hz'?(u.hz??defaultHz)*4:u.detune,dispersion=u.phase
 if(u.voices?.some(v=>v.cents!==undefined||v.hz!==undefined||v.phase!==undefined)){
  const pitches=voices.map(v=>v.cents+4*v.hz)
  const phases=voices.map(v=>v.phase)
  distance=(Math.max(...pitches)-Math.min(...pitches))*.5+Math.max(...voices.map(v=>v.blur))
  dispersion=Math.max(...voices.map(v=>v.scatter),Math.max(...phases)-Math.min(...phases))
 }
 const correlation=count===1?0:Math.exp(-distance/2-dispersion*6)
 return {voices,norm:1/Math.sqrt(count*(1+(count-1)*correlation))}
}
export function voicePhase(v:UnisonVoice,k:number,j:number){
 return v.phase+v.scatter*(wrap(k*.61803398875+j*.17320508076)-.5)
}
export function voiceCents(v:UnisonVoice,id:number){
 return v.blur?v.cents+v.blur*noise(v.seed,id):v.cents
}
/** Cache the transposition, pan law and phase outside the callback, once
 * per graph. All notes, including release tails, can share these values. */
export function prepareUnison(u:Unison,ids:number[]){
 const {voices,norm}=distribute(u)
 const lanes=voices.map((v,k)=>{
  const pa=(1+v.pan)*Math.PI/4
  const phase=v.scatter?Float64Array.from(ids,(_,j)=>voicePhase(v,k,j)):null
  const ratios=v.blur?Float64Array.from(ids,id=>2**(voiceCents(v,id)/1200)):null
  return {phase,ratios,ratio:2**(v.cents/1200),offset:v.hz,angle:v.phase,pan:v.pan,
   left:v.pan===1?0:Math.cos(pa),right:Math.sin(pa),gain:norm*dbToGain(v.gain)}
 })
 return {voices,norm,lanes}
}
export type UnisonPlan=ReturnType<typeof prepareUnison>
