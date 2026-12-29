import {clamp,TAU} from './model'

export const WAVE_SIZE=2048,MAX_FRAMES=256
export const waveSources=['sine','basic','triangle','saw','square','pulse','organ','glass','vowels','custom'] as const
export const warps=['off','sync','formant','quantize','bend','bendDown','squeeze','expand','pwm','mirror','fold','drive','asym'] as const
export const spectralModes=['off','vocode','formScale','stretch','inharmonic','smear','random','low','high','disperse','shepard','skew'] as const
export type Warp=typeof warps[number]
export type SpectralMode=typeof spectralModes[number]
export type WaveSource=typeof waveSources[number]
export interface WaveSpec {
 source:WaveSource;position:number;warp:Warp;amount:number;spectral:SpectralMode;depth:number
 asset?:{name:string;pcm:string}
}
export const defaultWave:WaveSpec={source:'sine',position:0,warp:'off',amount:.4,spectral:'off',depth:.4}
export interface WaveBank {
 // Depth-major, then frame. Each frame packs a band-limited pyramid.
 data:Float32Array;frames:number;depths:number;live:Warp
}
export const waveSizes=[64,64,64,64,64,128,256,512,1024,2048,2048]
export const waveStarts=waveSizes.map((_,i)=>waveSizes.slice(0,i).reduce((a,b)=>a+b,0))
export const waveStride=waveSizes.reduce((a,b)=>a+b,0)
const wrap=(x:number)=>x-Math.floor(x)

/** Four-point Lagrange interpolation around a periodic boundary. The length
 * of each cycle is a power of two. No branch or allocation at the seam. */
export function periodic(a:Float32Array|Float64Array,offset:number,n:number,phase:number){
 const x=wrap(phase)*n,i=Math.floor(x),t=x-i,mask=n-1
 const p=a[offset+((i-1)&mask)],q=a[offset+(i&mask)],r=a[offset+((i+1)&mask)],s=a[offset+((i+2)&mask)]
 return q+t*((-2*p-3*q+6*r-s)/6+t*((p-2*q+r)/2+t*((s-p)+3*(q-r))/6))
}
export function warpPhase(mode:Warp,x:number,a:number){
 switch(mode){
  case 'sync':return x*(1+7*a)
  case 'formant':return x*(1+5*a)
  case 'quantize':{
   const steps=2**(11-9*a)
   return x+(Math.round(x*steps)/steps-x)*a
  }
  case 'bend':return x/(1+7*a*(1-x))
  case 'bendDown':return x*(1+7*a)/(1+7*a*x)
  case 'squeeze':case 'expand':{
   const t=2*x-1,u=1+6*a
   return .5+.5*(mode==='squeeze'?t*u/(1+(u-1)*Math.abs(t)):t/(u-(u-1)*Math.abs(t)))
  }
  case 'pwm':{
   const mid=.5-.46*a
   return x<mid?.5*x/mid:.5+.5*(x-mid)/(1-mid)
  }
  case 'mirror':return x*(1-a)+a*(1-Math.abs(2*x-1))
  default:return x
 }
}
export function warpValue(mode:Warp,x:number,y:number,a:number){
 if(a===0)return y
 switch(mode){
  case 'formant':return y*(1-a*(.5+.5*Math.cos(TAU*x)))
  case 'fold':return 1-4*Math.abs(wrap((y*(1+6*a)+1)*.25)-.5)
  case 'drive':return y*(1+8*a)/(1+8*a*Math.abs(y))
  case 'asym':return y*(1+(y>0?4*a:0))/(1+4*a*Math.abs(y))
  default:return y
 }
}
export function warpSlope(mode:Warp,a:number){
 switch(mode){
  case 'sync':case 'bend':case 'bendDown':return 1+7*a
  case 'squeeze':case 'expand':case 'fold':return 1+6*a
  case 'pwm':return 1/(1-.92*a)
  case 'formant':return 1+5*a
  case 'mirror':return 1+a
  case 'quantize':case 'drive':case 'asym':return 1+2*a
  default:return 1
 }
}

// One cursor per oscillator/voice, with continuous interpolation between
// adjacent frames and spectral depths. No FFT or table allocation here.
function frameAt(b:WaveBank,level:number,phase:number,position:number,depth:number){
 const x=position*(b.frames-1),fi=Math.floor(x),fx=x-fi
 const y=depth*(b.depths-1),di=Math.floor(y),fy=y-di
 const a=b.data,n=waveSizes[level],k=(di*b.frames+fi)*waveStride+waveStarts[level]
 let v=periodic(a,k,n,phase)
 if(fx)v+=(periodic(a,k+waveStride,n,phase)-v)*fx
 if(fy){
  const m=k+b.frames*waveStride
  let w=periodic(a,m,n,phase)
  if(fx)w+=(periodic(a,m+waveStride,n,phase)-w)*fx
  v+=(w-v)*fy
 }
 return v
}
export function waveBand(freq:number,rate:number,mode:Warp,a:number){
 // Only crossfade levels whose top harmonic fits this pitch.
 const limit=rate*.49/Math.max(1,freq*warpSlope(mode,a))
 const level=clamp(Math.floor(Math.log2(limit)),0,10)
 return level===0?0:level-1+clamp((limit/(1<<level)-1)*5)
}
export function readWave(b:WaveBank,phase:number,band:number,pos:number,depth:number,amount:number){
 const mode=b.live,x=wrap(phase),p=mode==='off'?x:warpPhase(mode,x,amount)
 const level=Math.floor(band),t=band-level
 let y=frameAt(b,level,p,pos,depth)
 if(t)y+=(frameAt(b,level+1,p,pos,depth)-y)*t
 return mode==='off'?y:warpValue(mode,x,y,amount)
}
