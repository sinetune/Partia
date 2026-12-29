import * as wav from 'wavefile'
import {fft,ifft} from 'fourier-transform'
import {assetFromFrames} from './wave-build'
import {MAX_FRAMES,WAVE_SIZE as N} from './wave-read'

// The npm package exposes ESM in browser builds and CommonJS in Node.
const WaveFile=((Reflect.get(wav,'default')??wav) as typeof wav).WaveFile
export type Channel='left'|'right'|'mix'
export function importWave(bytes:Uint8Array,name:string,length:number,channel:Channel){
 if(bytes.length>24*1024*1024)throw Error('波表 WAV 大于 24 MiB，请截取所需的周期')
 let file
 try{file=new WaveFile(bytes)}catch{throw Error('无法读取 WAV 波表，请使用 PCM 或浮点 WAV')}
 const fmt=file.fmt as {numChannels:number;audioFormat:number}
 if(![1,3,65534].includes(fmt.audioFormat)||![1,2].includes(fmt.numChannels))throw Error('请使用单声道或立体声 PCM / 浮点 WAV')
 const pcm=file.getSamples(true),samples=pcm.length/fmt.numChannels
 const size=length<0?samples:length||Math.min(samples,N)
 if(!Number.isInteger(size)||size<16||size>65536||samples%size)throw Error('采样点数不能整除帧长，请检查帧长或选择单周期')
 const count=samples/size
 if(count>MAX_FRAMES)throw Error('导入超过 256 帧，请截取所需周期或增大帧长')
 const bits=parseInt(file.bitDepth),float=fmt.audioFormat===3||file.bitDepth.endsWith('f')||bits===64
 const scale=float?1:2**(1-bits)
 const frames:Float32Array[]=[]
 for(let k=0;k<count;k++){
  const src=new Float64Array(size)
  let mean=0
  for(let j=0;j<size;j++){
   const index=(k*size+j)*fmt.numChannels,l=pcm[index],r=fmt.numChannels===2?pcm[index+1]:l
   const x=((channel==='left'?l:channel==='right'?r:(l+r)*.5)-(bits===8?128:0))*scale
   if(!Number.isFinite(x)||Math.abs(x)>8)throw Error('WAV 含无效波表采样')
   mean+=(src[j]=x)/size
  }
  for(let j=0;j<size;j++)src[j]-=mean
  if(size===N)frames.push(Float32Array.from(src))
  else if(!(size&(size-1))){
   const [r,i]=fft(src),a=new Float64Array(N/2+1),b=a.slice()
   for(let h=1;h<Math.min(N,size)/2;h++){a[h]=r[h]*N/size;b[h]=i[h]*N/size}
   frames.push(Float32Array.from(ifft(a,b)))
  }else frames.push(Float32Array.from({length:N},(_,j)=>periodicArbitrary(src,j/N)))
 }
 return assetFromFrames(name,frames)
}
function periodicArbitrary(src:Float64Array,phase:number){
 const x=src.length*phase,j=Math.floor(x)
 return src[j]+(x-j)*(src[(j+1)%src.length]-src[j])
}
export function exportWave(frames:Float32Array[]){
 const pcm=new Float32Array(frames.length*N)
 frames.forEach((frame,i)=>pcm.set(frame,i*N))
 const file=new WaveFile()
 file.fromScratch(1,48000,'32f',pcm)
 return file.toBuffer()
}
