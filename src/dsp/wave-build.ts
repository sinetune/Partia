import {fft,ifft} from 'fourier-transform'
import {TAU,clamp,type Patch} from './model'
import {encodeFloats,floats} from './float-io'
import {MAX_FRAMES,WAVE_SIZE as N,periodic,waveSizes,waveStarts,waveStride,warpPhase,warpValue,
 type WaveSpec,type WaveSource,type SpectralMode,type Warp,type WaveBank} from './wave-read'

type Frame=Float32Array
const half=N/2
const builtin=new Map<WaveSource,Frame[]>()
const decoded=new WeakMap<object,{pcm:string;frames:Frame[]}>()

function removeDC(x:Frame,normalize=false){
 let dc=0,peak=0
 for(const v of x)dc+=v/x.length
 for(let i=0;i<x.length;i++)peak=Math.max(peak,Math.abs(x[i]-=dc))
 if(peak>1||(normalize&&peak>1e-7))for(let i=0;i<x.length;i++)x[i]/=peak
 return x
}
export function assetFromFrames(name:string,frames:Frame[]){
 if(!frames.length||frames.length>MAX_FRAMES)throw Error('波表需要 1–256 帧')
 const all=new Float32Array(N*frames.length)
 frames.forEach((x,i)=>{
  if(x.length!==N||!x.every(v=>Number.isFinite(v)&&Math.abs(v)<=16))throw Error('波表帧数据无效')
  all.set(x,i*N)
 })
 return {name:name.slice(0,100),pcm:encodeFloats(all)}
}
function harmonicFrame(amplitude:(h:number)=>number,phase=(h:number)=>0){
 const re=new Float64Array(half+1),im=re.slice()
 for(let h=1;h<half;h++){
  const a=amplitude(h)*half
  if(a){re[h]=Math.sin(phase(h))*a;im[h]=-Math.cos(phase(h))*a}
 }
 return removeDC(Float32Array.from(ifft(re,im)),true)
}
/** Copying A into the instrument is an explicit edit. Incompatible free
 * partials must never be rounded to the nearest harmonic behind the scenes. */
export function captureA(p:Patch){
 const re=new Float64Array(half+1),im=re.slice()
 for(const x of p.partials){
  if(!x.amp)continue
  const h=x.ratio
  if(!Number.isInteger(h)||h>=half)throw Error('A 含非整数倍分音或超出波表范围，请先静音这些分音')
  re[h]+=Math.sin(x.phase*TAU/360)*x.amp*half
  im[h]-=Math.cos(x.phase*TAU/360)*x.amp*half
 }
 return removeDC(Float32Array.from(ifft(re,im)))
}
function factory(source:WaveSource):Frame[]{
 const single=(fn:(t:number)=>number)=>[Float32Array.from({length:N},(_,j)=>fn(j/N))]
 switch(source){
  case 'sine':return single(t=>Math.sin(t*TAU))
  case 'triangle':return single(t=>1-2*Math.abs(2*(t+.25-Math.floor(t+.25))-1))
  case 'saw':return [harmonicFrame(h=>1/h)]
  case 'square':return [harmonicFrame(h=>h%2?1/h:0)]
  case 'basic':return (['sine','triangle','saw','square'] as const).map(s=>waveFrames({source:s})[0])
  case 'pulse':return Array.from({length:9},(_,k)=>removeDC(single(t=>t<.5-.055*k?1:-1)[0]))
  case 'organ':return Array.from({length:8},(_,k)=>harmonicFrame(h=>h===1?1:h<=k+2?.95/Math.sqrt(h):0))
  case 'glass':return Array.from({length:12},(_,k)=>harmonicFrame(h=>h===1?.9:h<70?
   Math.exp(-.085*(h-4-2*k)**2)*.38+Math.exp(-.02*(h-10-4*k)**2)*.15:0,h=>Math.sin(h*2.155)*1.7))
  case 'vowels':return [[3,19,26],[5,15,24],[8,12,24],[5,8,21],[3,6,20]].map(peaks=>
   harmonicFrame(h=>h<50?(.12+peaks.reduce((s,c)=>s+Math.exp(-.48*(h-c)**2),0))/Math.sqrt(h):0))
  default:throw Error('找不到自定义波表')
 }
}
export function waveFrames(w:Pick<WaveSpec,'source'|'asset'>):Frame[]{
 if(w.source!=='custom'){
  if(!builtin.has(w.source))builtin.set(w.source,factory(w.source))
  return builtin.get(w.source)!
 }
 const asset=w.asset
 if(!asset||!asset.pcm||asset.pcm.length>Math.ceil(MAX_FRAMES*N*4/3)*4)throw Error('自定义波表缺失或过长')
 const found=decoded.get(asset)
 if(found?.pcm===asset.pcm)return found.frames
 const all=floats(asset.pcm)
 if(!all.length||all.length%N||all.length>MAX_FRAMES*N||!all.every(x=>Number.isFinite(x)&&Math.abs(x)<=16))
  throw Error('自定义波表采样无效')
 const frames=Array.from({length:all.length/N},(_,j)=>all.subarray(j*N,(j+1)*N))
 decoded.set(asset,{pcm:asset.pcm,frames})
 return frames
}
export function blendFrame(frames:Frame[],position:number){
 const x=clamp(position)*(frames.length-1),k=Math.floor(x),t=x-k
 if(!t)return frames[k]
 const a=frames[k],b=frames[k+1],out=new Float32Array(N)
 for(let j=0;j<N;j++)out[j]=a[j]+t*(b[j]-a[j])
 return out
}

/** Positive frequency bins. Preserve the conjugate half through the real
 * inverse transform. All transforms have an exact zero-depth bypass. */
export function spectralFrame(input:Frame,mode:SpectralMode,t:number){
 if(!t||mode==='off')return input
 const [real,imag]=fft(Float64Array.from(input))
 const re=new Float64Array(half+1),im=re.slice()
 const put=(k:number,r:number,i:number)=>{
  if(k<1||k>=half)return
  const j=Math.floor(k),f=k-j
  re[j]+=r*(1-f);im[j]+=i*(1-f);re[j+1]+=r*f;im[j+1]+=i*f
 }
 for(let h=1;h<half;h++){
  let r=real[h],i=imag[h],gain=1
  switch(mode){
   case 'vocode':{
    // Local envelope applied to a phase-aligned harmonic carrier.
    let power=0
    for(let k=Math.max(1,h-2);k<=Math.min(half-1,h+2);k++)
     power+=(real[k]**2+imag[k]**2)*(3-Math.abs(k-h))/9
    r*=1-t;i=i*(1-t)-t*Math.sqrt(power)
    break
   }
   case 'formScale':{
    const x=Math.max(1,h/2**(2*t)),j=Math.floor(x),f=x-j
    const mag=Math.hypot(real[j],imag[j])*(1-f)+Math.hypot(real[j+1],imag[j+1])*f
    const angle=Math.atan2(i,r)
    r=Math.cos(angle)*mag;i=Math.sin(angle)*mag
    break
   }
   case 'stretch':put(1+(h-1)*(1+3*t),r,i);continue
   case 'inharmonic':put(h**(1+.42*t),r,i);continue
   case 'smear':{
    const span=Math.min(12,Math.floor(.15*h)+2)
    for(let k=-span;k<=span;k++){
     const g=t*(span+1-Math.abs(k))/(span+1)**2
     put(h+k,r*g,i*g)
    }
    gain=1-t;break
   }
   case 'random':gain=1+t*Math.sin(12.9898*h+Math.sin(7.15*h)*87.359);break
   case 'low':gain=clamp(1+5*(1-h/(half**(1-t))));break
   case 'high':gain=clamp(1+5*(h/half**t-1));break
   case 'disperse':{
    const a=t*Math.PI*(h-1)*.5*(1+.22*Math.log2(h))
    const cos=Math.cos(a),sin=Math.sin(a),p=r
    r=r*cos-i*sin;i=i*cos+p*sin;break
   }
   case 'shepard':{
    const a=Math.cos(t*Math.PI/2),b=Math.sin(t*Math.PI/2)
    put(h,r*a,i*a);put(h*2,r*b,i*b);continue
   }
   case 'skew':gain=2**(t*(Math.min(6,Math.log2(h))-2)*.75);break
  }
  put(h,r*gain,i*gain)
 }
 re[half]=0
 return removeDC(Float32Array.from(ifft(re,im)))
}
export function warpFrame(input:Frame,mode:Warp,t:number){
 if(!t||mode==='off')return input
 // Process four times the stored resolution and truncate before decimating.
 const size=N*4,s=new Float64Array(size)
 for(let j=0;j<size;j++){
  const x=j/size
  s[j]=warpValue(mode,x,periodic(input,0,N,warpPhase(mode,x,t)),t)
 }
 const [r,i]=fft(s),re=new Float64Array(half+1),im=re.slice()
 for(let h=1;h<half;h++){re[h]=r[h]/4;im[h]=i[h]/4}
 return removeDC(Float32Array.from(ifft(re,im)))
}
export function processFrame(frame:Frame,w:WaveSpec){
 return warpFrame(spectralFrame(frame,w.spectral,w.depth),w.warp,w.amount)
}
export function renderedFrames(w:WaveSpec){
 return waveFrames(w).map(f=>processFrame(f,w))
}
export function renderCurrent(w:WaveSpec){
 const frames=waveFrames(w),x=w.position*(frames.length-1),i=Math.floor(x)
 const a=processFrame(frames[i],w)
 return i===x?a:blendFrame([a,processFrame(frames[i+1],w)],x-i)
}
export function bake(w:WaveSpec,what:'current'|'all'|'sweep'){
 const frames=what==='current'?[renderCurrent(w)]:what==='all'?renderedFrames(w):
  Array.from({length:32},(_,i)=>renderCurrent({...w,depth:w.depth*i/31,amount:w.amount*i/31}))
 return {...w,source:'custom' as const,asset:assetFromFrames(what==='sweep'?'Warp Sweep':'Warp Print',frames),
  position:what==='all'?w.position:what==='sweep'?1:0,warp:'off' as const,spectral:'off' as const}
}

function pyramid(frame:Frame,data:Float32Array,offset:number){
 // fft() reuses its own scratch buffers. Take a copy before calling ifft().
 const [r,i]=fft(Float64Array.from(frame)),re=r.slice(),im=i.slice()
 for(let level=0;level<waveSizes.length;level++){
  const n=waveSizes[level],cap=Math.min(1<<level,n/2-1)
  const a=new Float64Array(n/2+1),b=a.slice()
  for(let h=1;h<=cap;h++){a[h]=re[h]*n/N;b[h]=im[h]*n/N}
  data.set(ifft(a,b),offset+waveStarts[level])
 }
}

// One prepared bank can serve every keyboard note and Unison lane. Keep only
// the latest preparation per immutable source, including for knob drags.
const banks=new WeakMap<Frame[],{key:string;value:WaveBank}>()
export function prepareWave(w:WaveSpec,scan:boolean,morph:boolean,warp:boolean){
 if(w.source==='sine'&&w.spectral==='off'&&w.warp==='off')return undefined
 const frames=waveFrames(w)
 const dynamicSpectrum=morph&&w.spectral!=='off'
 const live=warp?w.warp:'off'
 // For a fixed position only the two neighbouring frames are needed. This
 // also keeps a full 256-frame imported table cheap to audition and warp.
 const x=w.position*(frames.length-1),first=scan?0:Math.floor(x),end=scan?frames.length:Math.ceil(x)+1
 const count=scan?frames.length:1
 const depths=dynamicSpectrum?Math.max(3,Math.min(33,1+Math.floor(384/count))):1
 const key=[scan?'scan':w.position,w.spectral,dynamicSpectrum?'cv':w.depth,w.warp,live==='off'?w.amount:'cv'].join('/')
 const old=banks.get(frames)
 if(old?.key===key)return old.value
 const data=new Float32Array(waveStride*count*depths)
 for(let d=0;d<depths;d++){
  const spec={...w,depth:depths>1?d/(depths-1):w.depth,warp:live==='off'?w.warp:'off' as const}
  if(scan){
   for(let f=0;f<end;f++)pyramid(processFrame(frames[f],spec),data,(d*count+f)*waveStride)
  }else{
   const left=processFrame(frames[first],spec)
   const src=end===first+1?left:blendFrame([left,processFrame(frames[first+1],spec)],x-first)
   pyramid(src,data,d*waveStride)
  }
 }
 const value={data,frames:count,depths,live}
 banks.set(frames,{key,value})
 return value
}
