import synth from '@audio/sinusoidal-synth'
import {TAU, type ClipKey, type Clip,clamp} from './model'
/** Synthesized, single-event test materials. These are ordinary PCM inputs to the
 * same analysis pipeline as a file dropped by the performer. No playback shortcut. */
export const materials:Record<ClipKey,{label:string;name:string;ref:number}> = {
 alloy:{label:'合金敲击',name:'Alloy Strike.wav',ref:57},
 vowel:{label:'元音滑变',name:'Vowel Sweep.wav',ref:45},
 haze:{label:'玻璃和弦',name:'Glass Veil.wav',ref:48},
 dust:{label:'空气颗粒',name:'Silver Dust.wav',ref:60},
 test:{label:'550 Hz 校准',name:'550 Hz.wav',ref:69}
}
function prng(s:number){return ()=>{s=(s*16807)%2147483647;return s/1073741824-1}}
export function makeClip(key:ClipKey):Clip {
 const rate=48000,hop=96,frameSize=192,sec=key==='dust'?1.8:key==='test'?2:key==='alloy'?2.8:3.6
 const length=Math.round(sec*rate),frames=Math.ceil(length/hop),rnd=prng(333)
 const partials:{start:number;freqs:number[];amps:number[]}[]=[]
 function add(freq:number,level:(t:number)=>number,drift:(t:number)=>number=()=>1){
  const freqs=[],amps=[]
  for(let k=0;k<frames;k++){
   const t=k*hop/rate
   freqs.push(freq*drift(t))
   amps.push(level(t)*Math.min(1,t/.006,(sec-t)/.075))
  }
  partials.push({start:0,freqs,amps})
 }
 if(key==='test')add(550,()=>1)
 if(key==='alloy'){
  const ratios=[1,1.997,2.71,3.93,5.405,6.83,7.44,8.87,10.45,11.131,12.95,14.7,15.31,16.9,17.43,19.55,22.1,24.66,25.37,27.01,30.28,31.784,34.15,38.42,40.21,44.36,49.7,55.91,61.101]
  ratios.forEach((r,k)=>{
   const a=(k<2?.85:.6+.35*rnd())/(1+k*.41)
   const d=.85+.125*k+.5*rnd()
   add(220*r,t=>a*Math.exp(-t*d)*(.8+.2*Math.cos(TAU*(.75+k*.15)*t)),t=>1+.01*Math.exp(-t*20)+.0009*Math.sin(12*t+k))
  })
 } else if(key==='vowel'){
  for(let k=1;k<=50;k++){
   add(110*k,t=>{
    const x=.5-.5*Math.cos(TAU*t/sec)
    const form=(c:number,q:number)=>Math.exp(-(((110*k-c)/q)**2))
    return (.14+form(810-480*x,130)*.6+form(1110+1350*x,175)+.45*form(2670+260*x,240)+.23*form(3660,260))/Math.sqrt(k)
   },t=>1+.004*Math.sin(t*TAU*4.6))
  }
 } else if(key==='haze'){
  for(const pitch of [130.8128,155.5635,195.9977,246.9417,293.6648]){
   for(let h=1;h<=11;h++){
    const rand=rnd()
    add(pitch*h,t=>Math.min(1,t*2+.02)*(.53+.45*Math.sin(TAU*t*(.16+.085*h)+rand*3))/(h**.83),t=>1+.0025*Math.sin(5*t+rand*4))
   }
  }
 } else if(key==='dust'){
  for(let k=1;k<=40;k++){
   const time=.12+.012*k*(2+rnd())
   add(320+k*168*(.95+rnd()*.09),t=>.16*Math.exp(-Math.max(0,t-time)*8)*Math.min(1,Math.max(0,t-time)*110),t=>1+.04*Math.sin(9*t+k))
  }
 }
 const pcm=synth({partials,frames,fs:rate,hop,frameSize},{length})
 let peak=0,prev=0
 for(let i=0;i<pcm.length;i++){
  const t=i/rate,u=rnd()
  const noise=key==='alloy'?.52*Math.exp(-42*t):key==='vowel'?.012:key==='dust'?.46*(.02+Math.sin(8*t)**6):0
  pcm[i]+=(u-.79*prev)*noise*clamp(t*400)*clamp((sec-t)*30)
  prev=u;peak=Math.max(peak,Math.abs(pcm[i]))
 }
 for(let i=0;i<pcm.length;i++)pcm[i]*=.84/peak
 return {factory:key,pcm,name:materials[key].name,rate}
}
