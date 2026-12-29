import type {Plan} from '../dsp/graph'
import {type Bank, type Clip} from '../dsp/model'
import type {Meter} from '../dsp/engine'
import {freshSeed} from '../dsp/random'

function moduleURL(code:string){
 return URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
}
export function getKernel(){
 try{
  const data=Uint8Array.from(atob(MATRIX_B64),ch=>ch.charCodeAt(0))
  return new WebAssembly.Module(data)
 }catch{return undefined}
}
export class JobQueue {
 worker:Worker
 jobs=new Map<number,{ok:(x:any)=>void,bad:(err:Error)=>void,progress?:(n:number)=>void}>()
 serial=0
 constructor(){
  const url=moduleURL(WORKER_JS)
  this.worker=new Worker(url)
  URL.revokeObjectURL(url)
  this.worker.onmessage=({data:m})=>{
   const job=this.jobs.get(m.id)
   if(!job)return
   if(m.progress!==undefined){job.progress?.(m.progress);return}
   this.jobs.delete(m.id)
   if(m.error)job.bad(new Error(m.error));else job.ok(m)
  }
  this.worker.onerror=e=>{
   for(const job of this.jobs.values())job.bad(Error(e.message||'无法启动后台分析线程'))
   this.jobs.clear()
  }
 }
 run(data:any,progress?:(n:number)=>void):Promise<any>{
  return new Promise((ok,bad)=>{
   const id=++this.serial
   this.jobs.set(id,{ok,bad,progress})
   try{this.worker.postMessage({...data,id})}catch(e){this.jobs.delete(id);bad(e)}
  })
 }
 close(){this.worker.terminate();this.jobs.clear()}
}
export class BrowserAudio {
 private readonly lfoSession=freshSeed()
 depth=6;threads=1;underruns=0;lanes:number[]=[]
 private workers:Worker[]=[]
 private installWorkers(){
  const node=this.node
  if(!node||!this.ctx)return
  const channels:MessagePort[]=[]
  const pool:Worker[]=[]
  try{
   if(this.threads>1){
    const url=moduleURL(VOICE_JS)
    try{
     for(let i=0;i<this.threads;i++){
      const w=new Worker(url,{name:'Partia voices '+(i+1)})
      pool.push(w)
      const {port1,port2}=new MessageChannel()
      channels.push(port1)
      w.onerror=()=>{if(this.workers.includes(w))this.fallback('声部线程启动失败')}
      w.postMessage({port:port2,rate:this.ctx!.sampleRate,simd:this.simd},[port2])
     }
    }finally{URL.revokeObjectURL(url)}
   }
   node.port.postMessage({type:'pool',depth:this.depth,ports:channels},channels)
  }catch(error){
   pool.forEach(w=>w.terminate())
   throw error
  }
  this.workers.forEach(w=>w.terminate())
  this.workers=pool;this.sentBank=null;this.underruns=this.load=0;this.lanes=[]
  this.observe(this.probeGroup,this.probeUnit)
 }
 private fallback(reason:string){
  this.kill();this.threads=1;this.installWorkers()
  this.onRate(this.ctx!.sampleRate);this.onIssue(reason+'，已切回低延迟模式')
 }
 setThreads(n:number,depth=this.depth){
  if(this.threads===n&&this.depth===depth)return
  if(this.pressed.size||this.meter.notes)throw Error('请等尾音释放，或按 Esc 全停后切换渲染线程')
  const old=this.threads,oldDepth=this.depth
  this.threads=n;this.depth=depth
  try{this.installWorkers()}catch(e){this.threads=old;this.depth=oldDepth;throw e}
  this.onRate(this.ctx?.sampleRate??48000)
 }
 ctx?:AudioContext;node?:AudioWorkletNode;scope?:AnalyserNode;buffer=new Float32Array(2048)
 visual?:Float32Array
 probe?:Float32Array;settings?:Float32Array;probeGroup='';probeUnit=''
 observe(group='',unit=''){
  this.probeGroup=group;this.probeUnit=unit;this.probe=this.settings=undefined
  this.node?.port.postMessage({type:'probe',group,unit})
 }
 private pendingOff=new Set<number>()
 private sent=new Set<number>()
 pending?:Promise<void>;simd=getKernel();sentBank:Bank|null=null
 meter:Meter={notes:0,peakL:0,peakR:0,position:0,levels:{},oscillators:0,hot:false,note:-1,held:0,amount:0}
 load=0
 plan?:Plan;bank:Bank|null=null;pressed=new Set<number>();failed=false
 previewNode?:AudioBufferSourceNode
 onStatus=()=>{}
 onIssue=(msg:string)=>{}
 onReject=(id:number)=>{}
 onPreviewEnd=()=>{}
 onRate=(sr:number)=>{}
 get active(){return this.ctx?.state==='running'&&!!this.node&&!this.failed}
 private async create(ctx:AudioContext){
  // Chrome rejects blob:null worklets on file: origins. A self-contained data module
  // works on file: and avoids a local server for the downloaded prototype.
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(WORKLET_JS)
  {
   if(!ctx.audioWorklet)throw Error('请用桌面 Chrome 或 Edge 在本机打开，或运行源码内的 localhost 服务。')
   await ctx.audioWorklet.addModule(url)
   const node=new AudioWorkletNode(ctx,'partia-v4',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{simd:this.simd}})
   node.onprocessorerror=()=>{this.failed=true;this.onIssue('实时音频线程停止，请重新启用音频');this.onStatus()}
   node.port.onmessage=({data:m})=>{
    if(m.type==='meter'){
     this.underruns=m.underruns??0;this.lanes=m.lanes??[];this.meter=m.meter;this.visual=m.visual
     const selected=m.unit===this.probeUnit&&m.group===this.probeGroup
     this.probe=selected?m.view:undefined;this.settings=selected?m.settings:undefined
     this.load=m.load
    }
    if(m.type==='warning')this.onIssue(m.message)
    if(m.type==='busy'){this.pressed.delete(m.id);this.pendingOff.delete(m.id);this.sent.delete(m.id);this.onReject(m.id)}
    if(m.type==='error'){if(this.threads>1)this.fallback(m.message);else this.onIssue(m.message)}
   }
   this.node=node
   try{this.installWorkers()}catch{
    this.threads=1;this.installWorkers();this.onIssue('无法创建并行声部，使用低延迟模式')
   }
   this.scope=ctx.createAnalyser();this.scope.fftSize=this.buffer.length
   node.connect(this.scope);this.scope.connect(ctx.destination)
   this.sentBank=null
   this.onRate(ctx.sampleRate)
   // onRate recompiles for the real device rate and supplies the initial plan.
   this.onStatus()
  }
 }
 async enable(){
  if(this.failed){this.failed=false;this.node?.disconnect();this.node=undefined}
  if(!this.ctx||this.ctx.state==='closed'){
   this.ctx=new AudioContext({latencyHint:'interactive'})
   this.ctx.onstatechange=()=>this.onStatus()
  }
  const ctx=this.ctx
  const resume=ctx.state!=='running'?ctx.resume():undefined
  if(!this.node&&!this.pending){
   this.pending=this.create(ctx).finally(()=>{this.pending=undefined})
  }
  await Promise.all([resume,this.pending])
  this.onStatus()
 }
 async toggle(){
  if(this.active){this.kill();await this.ctx!.suspend();this.onStatus()}
  else await this.enable()
 }
 update(p:Plan,b:Bank|null){
  this.plan=p;this.bank=b
  if(!this.node)return
  const changed=this.sentBank!==b
  this.node.port.postMessage({type:'set',plan:p,bank:changed?b:undefined,lfoSession:this.lfoSession})
  this.sentBank=b
 }
 async press(id:number,note:number,velocity:number){
  this.pressed.add(id)
  try{
   if(!this.active)await this.enable()
   if(this.pressed.has(id)){
    this.node!.port.postMessage({type:'on',id,note,velocity})
    this.sent.add(id)
    if(this.pendingOff.has(id))this.release(id)
   }
  }catch(e){this.pressed.delete(id);this.pendingOff.delete(id);this.sent.delete(id);this.onReject(id);throw e}
 }
 release(id:number){
  if(!this.pressed.has(id))return
  if(!this.sent.has(id)){this.pendingOff.add(id);return}
  this.pressed.delete(id);this.pendingOff.delete(id);this.sent.delete(id)
  this.node?.port.postMessage({type:'off',id})
 }
 seek(value:number){this.node?.port.postMessage({type:'seek',value})}
 stopPreview(){
  const s=this.previewNode
  if(s){s.onended=null;try{s.stop()}catch{};s.disconnect();this.previewNode=undefined;this.onPreviewEnd()}
 }
 playPCM(c:Clip,r?:Float32Array){
  this.stopPreview()
  const ctx=this.ctx!
  const out=ctx.createBuffer(r?2:1,c.pcm.length,c.rate)
  out.getChannelData(0).set(c.pcm)
  if(r)out.getChannelData(1).set(r)
  const src=ctx.createBufferSource(),vol=ctx.createGain()
  src.buffer=out
  const at=ctx.currentTime,dur=out.duration,t=Math.min(.006,dur/4)
  const level=Math.min(.86,.75*10**(((this.plan?.patch.level??-10)+10)/20))
  vol.gain.setValueAtTime(0,at);vol.gain.linearRampToValueAtTime(level,at+t)
  vol.gain.setValueAtTime(level,at+dur-t);vol.gain.linearRampToValueAtTime(0,at+dur)
  src.connect(vol);vol.connect(this.scope!)
  src.onended=()=>{src.disconnect();vol.disconnect();if(this.previewNode===src){this.previewNode=undefined;this.onPreviewEnd()}}
  this.previewNode=src;src.start()
 }
 bend(value:number){this.node?.port.postMessage({type:'bend',value})}
 kill(){this.pendingOff.clear();this.sent.clear();this.pressed.clear();this.stopPreview();this.node?.port.postMessage({type:'kill'})}
}
export async function decode(file:File):Promise<AudioBuffer>{
 if(file.size>180*1024*1024)throw Error('音频大于 180 MB，请先截取所需片段')
 try{
  const ctx=new OfflineAudioContext(1,1,48000)
  return await ctx.decodeAudioData(await file.arrayBuffer())
 }catch{throw Error('无法解码这份文件。请使用有效的 WAV、MP3、FLAC 或浏览器支持的音频。')}
}
export function cut(buffer:AudioBuffer,name:string,mode:'mix'|'left'|'right',begin:number,end:number):Clip{
 const a=Math.round(buffer.sampleRate*begin)
 const n=Math.min(buffer.length-a,5*buffer.sampleRate,Math.max(1,Math.round((end-begin)*buffer.sampleRate)))
 const left=buffer.getChannelData(0),right=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1))
 const pcm=new Float32Array(n)
 for(let i=0;i<n;i++){
  const s=mode==='mix'?(left[a+i]+right[a+i])*.5:mode==='left'?left[a+i]:right[a+i]
  pcm[i]=Number.isFinite(s)?Math.max(-3,Math.min(s,3)):0
 }
 return {name:name.slice(0,100),rate:buffer.sampleRate,pcm}
}
export function download(file:Uint8Array,name:string,type='application/octet-stream'){
 const url=URL.createObjectURL(new Blob([new Uint8Array(file)],{type}))
 const link=document.createElement('a')
 link.href=url;link.download=name.replace(/[\/:*?"<>|]/g,'-')
 document.body.append(link);link.click();link.remove()
 setTimeout(()=>URL.revokeObjectURL(url),12000)
}
