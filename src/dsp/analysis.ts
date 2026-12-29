import track,{type Partial as Track,type SinusoidalModel} from '@audio/sinusoidal-track'
import residual from '@audio/sinusoidal-residual'
import {fft} from 'fourier-transform'
import {bands, clamp, hz, TAU, type Bank, type Partial, type Clip} from './model'

export interface Analysis {
 rate:number; length:number; frameSize:number; hop:number; frames:number
 traces: {track:Track; score:number; freq:number}[]
 noise:Float32Array
 level:number
 estimated:number|null
}
export function analyze(clip:Clip):Analysis {
 const {pcm,rate}=clip
 if (!pcm.length || pcm.length>rate*5.01 || !(rate>=8000&&rate<=192000)) throw Error('请选择不超过 5 秒的音频片段')
 // At 48k this covers ~85ms, with ~5.33ms between consecutive frames.
 const frameSize=rate>=128000?16384:rate>=64000?8192:rate>=32000?4096:2048
 const hop=frameSize/16,pad=frameSize
 const padded=new Float32Array(Math.ceil((pcm.length+pad*2)/hop)*hop)
 // No abrupt truncation at the outer edge of the synthesis windows.
 let maximum=0
 for(let j=0;j<pcm.length;j++){
  const x=Number.isFinite(pcm[j])?clamp(pcm[j],-4,4):0
  padded[j+pad]=x;maximum=Math.max(maximum,Math.abs(x))
 }
 const relative=Math.max(maximum,.0005)
 const data=track(padded,{fs:rate,frameSize,hop,maxPartials:128,maxJump:72,threshold:-55})
 const traces:Analysis['traces']=[]
 for(const tr of data.partials){
  let energy=0,logSum=0,peak=0,diff=0
  for(let i=0;i<tr.freqs.length;i++){
   const a=tr.amps[i],v=a*a
   peak=Math.max(peak,a);energy+=v;logSum+=v*Math.log(tr.freqs[i])
   if(i)diff+=Math.abs(Math.log2(tr.freqs[i]/tr.freqs[i-1]))
  }
  if(!(peak>relative*.0015&&energy>0))continue
  const freq=Math.exp(logSum/energy)
  if(!Number.isFinite(freq)||freq<17||freq>Math.min(rate*.492,22200)) continue
  const n=tr.amps.length
  const quick=n*hop/rate<.047
  // Keep coherent tracks, leaving short jittery high peaks for the noise model.
  if(quick&&peak<relative*.038&&freq>550||diff/n>.025&&peak<relative*.03)continue
  traces.push({track:tr,score:energy*(1+Math.min(.7,n*.002)),freq})
 }
 traces.sort((a,b)=>b.score-a.score)
 const model:SinusoidalModel={...data,partials:traces.map(t=>t.track)}
 const res=residual(padded,{model})
 // Shorter, independent analysis for broadband transients and noisy material.
 const size=frameSize/8,w=new Float64Array(size),binBand=new Uint8Array(size/2)
 for(let i=0;i<size;i++)w[i]=.5-.5*Math.cos(TAU*i/size)
 for(let k=1;k<size/2;k++){
  let j=0
  while(j<bands.length-1 && k*rate/size>Math.sqrt(bands[j]*bands[j+1]))j++
  binBand[k]=j
 }
 const buf=new Float64Array(size),noise=new Float32Array(data.frames*bands.length)
 let maxRms=0
 for(let t=0;t<data.frames;t++){
  const start=t*hop+frameSize/2-size/2
  let rms=0
  for(let i=0;i<size;i++){
   const j=start+i
   const v= (j>=pad&&j<pad+pcm.length&&Number.isFinite(res[j]))?clamp(res[j],-1.5*relative,1.5*relative):0
   buf[i]=v*w[i];rms+=padded[j]**2
  }
  maxRms=Math.max(maxRms,Math.sqrt(rms/size))
  const [re,im]=fft(buf)
  for(let k=1;k<size/2;k++)noise[t*bands.length+binBand[k]]+=re[k]**2+im[k]**2
  for(let b=0;b<bands.length;b++){
   const i=t*bands.length+b
   noise[i]=Math.sqrt(noise[i]*2/(size*size*.375))
  }
 }
 const level=maximum<1e-6?0:Math.min(16,.87/Math.max(maxRms,relative*.19,.0001))
 for(let i=0;i<noise.length;i++)noise[i]=clamp(noise[i]*level,0,1)
 const fund=traces.slice(0,16).filter(x=>x.freq<1750&&x.score>traces[0].score*.17).sort((a,b)=>a.freq-b.freq)[0]
 return {frames:data.frames,hop,frameSize,length:pcm.length,rate,traces,noise,level,
  estimated:fund?clamp(Math.round(69+12*Math.log2(fund.freq/440)),12,108):null}
}
/** Reserve a single A slot throughout each B trajectory. Non-overlapping trajectories
 * can reuse the same slot after a silent frame. Pairing never runs in the audio callback. */
export function pair(data:Analysis,partials:Partial[],ref:number):Bank{
 const {frames,frameSize,hop,length,rate,noise,traces,level}=data
 const stride=partials.length+1
 const freq=new Float32Array(frames*stride),amp=new Float32Array(freq.length)
 const root=hz(ref)
 const order=partials.map((p,i)=>({slot:i+1,anchor:Math.log2(p.ratio*root),silent:p.amp<1e-6}))
 let assigned=0
 for(const {track:t,freq:f} of traces){
  const mid=Math.log2(f),end=Math.min(frames,t.start+t.amps.length)
  let best=0,score=Infinity
  search:for(let i=0;i<order.length;i++){
   const p=order[i]
   const cost=Math.abs(mid-p.anchor)+(p.silent?.32:0)
   if(cost>=score)continue
   for(let j=Math.max(0,t.start-1);j<Math.min(frames,end+1);j++)if(freq[j*stride+p.slot])continue search
   score=cost;best=p.slot
  }
  if(!best)continue
  assigned++
  for(let j=t.start;j<end;j++){
   const k=j-t.start,at=j*stride+best
   freq[at]=t.freqs[k]/root
   amp[at]=clamp(t.amps[k]*level,0,2)
  }
 }
 return {frames,stride,duration:length/rate,origin:frameSize/(2*hop),step:length/hop,freq,amp,noise,bands:bands.length,tracks:assigned}
}
export function readSlot(b:Bank,slot:number,pos:number):[number,number] {
 if(slot>=b.stride)return [0,0]
 const frame=clamp(b.origin+clamp(pos)*b.step,0,b.frames-1.00001),i=Math.floor(frame),t=frame-i
 const a=i*b.stride+slot,c=a+b.stride
 const f1=b.freq[a],f2=b.freq[c]
 return [f1&&f2?f1+t*(f2-f1):f1||f2,b.amp[a]+t*(b.amp[c]-b.amp[a])]
}
