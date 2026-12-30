import {clamp,hz} from './model'
import type {Cell} from './cells'

/** Interval 0 is the original partial. Other entries are signed semitone
 * offsets. Neither copies nor pitch quantization change the patch's IDs. */
export interface Chord {
 kind:'chord'
 mode:'stack'|'snap'
 intervals:number[]
 /** Fixed pitch class (C = 0) and degrees above it, independent of the stack. */
 tonic?:number
 scale?:number[]
 wet:number
}
export const majorPentatonic=[0,2,4,7,9]
export const minorPentatonic=[0,3,5,7,10]
const tonicHz=Array.from({length:12},(_,i)=>hz(60+i))
export const pitchClasses=(notes:readonly number[])=>[...new Set(notes.map(n=>(n%12+12)%12))].sort((a,b)=>a-b)
export const chordPresets=[
 ['大三和弦 · Maj',[0,4,7]],['小三和弦 · Min',[0,3,7]],
 ['纯五度 · 5',[0,7]],['挂二 · Sus2',[0,2,7]],['挂四 · Sus4',[0,5,7]],
 ['减三和弦 · Dim',[0,3,6]],['增三和弦 · Aug',[0,4,8]],
 ['大七和弦 · Maj7',[0,4,7,11]],['小七和弦 · Min7',[0,3,7,10]],
 ['属七和弦 · 7',[0,4,7,10]],['半减七 · m7♭5',[0,3,6,10]],
 ['加九和弦 · Add9',[0,4,7,14]],['大九和弦 · Maj9',[0,4,7,11,14]],
 ['小九和弦 · Min9',[0,3,7,10,14]]
] as const
export const MAX_CHORD_TONES=8
export const validIntervals=(xs:number[])=>xs.length>0&&xs.length<=MAX_CHORD_TONES&&xs[0]===0&&
 xs.every(x=>Number.isInteger(x)&&x>=-36&&x<=36)&&new Set(xs).size===xs.length
export function chordPreset(xs:number[]){
 return chordPresets.findIndex(([,notes])=>xs.length===notes.length&&notes.every((n,i)=>n===xs[i]))
}
export function snapFrequency(freq:number,tonic:number,intervals:number[],wet:number){
 if(!wet||!(freq>0&&tonic>0&&Number.isFinite(freq)))return freq
 const pitch=12*Math.log2(freq/tonic)
 let move=Infinity
 for(let k=0;k<intervals.length;k++){
  const note=intervals[k]
  const delta=note+12*Math.ceil((pitch-note)/12-.5-1e-12)-pitch
  // A tie resolves to the lower pitch, independent of chord ordering.
  if(Math.abs(delta)<Math.abs(move)-1e-10||Math.abs(Math.abs(delta)-Math.abs(move))<=1e-10&&delta<move)move=delta
 }
 return freq*2**(move*wet/12)
}

/** Each row keeps the input ordering. A downstream node can therefore use
 * the original harmonic ranks even for inherited or sparse partial sets. */
export function applyChord(dst:Cell,src:Cell,fx:Chord,ratios:number[],amount:number){
 const wet=clamp(amount),n=src.freq.length
 const tonic=tonicHz[fx.tonic??0],notes=fx.scale??majorPentatonic
 const count=fx.mode==='stack'?ratios.length:1
 const scale=1/Math.sqrt(1+(count-1)*wet*wet)
 const unit=1/(1+(count-1)*wet)
 dst.frame=src.frame;dst.amount=src.amount
 for(let k=0;k<count;k++){
  const off=n*k,gain=(k?wet:1)*scale
  dst.phase.set(src.phase,off);dst.panL.set(src.panL,off);dst.gain.set(src.gain,off)
  for(let j=0;j<n;j++){
   dst.freq[off+j]=fx.mode==='snap'?snapFrequency(src.freq[j],tonic,notes,wet):src.freq[j]*ratios[k]
   dst.amp[off+j]=src.amp[j]*gain
  }
  for(let r=0;r<src.weights.length;r++)dst.weights[k*src.weights.length+r]=src.weights[r]*(k?wet:1)*unit
 }
}
