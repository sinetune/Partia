import {fft} from 'fourier-transform'
import {BrowserAudio} from './audio'
import {type Clip,type Bank,type Patch,clamp} from '../dsp/model'
import {compile,type Plan} from '../dsp/graph'
import {validate} from '../dsp/file'
import {type Snapshot,hostKeys,material,program,encodeFloats,unpackMaterial,TableUploads} from '../dsp/plugin-wire'
import type {Studio} from '../ui/studio'

type Port=EventTarget&{postMessage:(text:string)=>void}
const getPort=()=>(window as unknown as {chrome:{webview:Port}}).chrome.webview
const send=(data:object)=>getPort().postMessage(JSON.stringify(data))

/** The editor never creates an AudioContext. All playback, including the
 * on-screen keyboard and sample preview, exits through the host's output. */
export class PluginAudio extends BrowserAudio {
 private studio?:Studio
 private tables=new TableUploads()
 private lastPatch?:Patch
 private muted=false
 private live=false
 private audition=false
 private started=false
 private down:number[]=[]
 private osc=new Float64Array(2048)
 override get active(){return this.live&&!this.muted}
 constructor(){
  super()
  this.scope={
   getFloatTimeDomainData:(buf:Float32Array)=>buf.set(this.osc),
   getByteFrequencyData:(buf:Uint8Array)=>{
    const [a,b]=fft(this.osc)
    for(let i=0;i<buf.length;i++)buf[i]=255*clamp(1+20*Math.log10(Math.max(1e-6,Math.hypot(a[i],b[i])/1024))/82)
   }
  } as unknown as AnalyserNode
 }
 connect(s:Studio){
  this.studio=s
  getPort().addEventListener('message',event=>{
   const m=(event as MessageEvent).data
   try{
    if(m.type==='restore'){
     this.tables.reset()
     const data=m.state as Snapshot
     const p=validate(data.patch),{clip,bank}=unpackMaterial(data.material)
     if(s.scheduled)cancelAnimationFrame(s.scheduled)
     s.gen++;clearTimeout(s.mapTimer);s.scheduled=0;s.analyzing=false
     this.live=true;this.muted=m.muted;this.lastPatch=p;this.sentBank=this.bank=bank
     s.p=p;s.token=bank.token??'native';s.clip=clip;s.bank=bank;s.factory=data.factory
     s.selected=p.groups[0].id;s.lastMidi=p.ref;s.octave=clamp(Math.floor(p.ref/12)-1,0,6)
     s.selection=[];s.rangeStart=0;s.focused=1;s.history=[];s.redoStack=[];s.dirty=false
     s.pressed.clear();s.playing.clear();this.down=[];s.held=undefined;s.dialog=null;s.preview=''
     s.sr=m.rate;this.plan=s.plan=compile(p,s.sr,false)
     this.started=true;s.notify()
    }else if(m.type==='params'){
     // Host automation updates controls without creating undo steps or echoing
     // the same automation back as an edit gesture.
     const sameGraph=s.sr===m.rate&&s.plan.patch===s.p
     const next={...s.p,...m.values}
     if(this.lastPatch===s.p)this.lastPatch=next
     s.p=next;s.sr=m.rate
     // The six exposed parameters don't change topology or the voice layout.
     this.plan=s.plan=sameGraph?{...s.plan,patch:next}:compile(s.p,s.sr,false)
     s.notify()
    }else if(m.type==='meter'){
     const pressed:number[]=m.keysDown??[]
     if(pressed.length!==this.down.length||pressed.some((x,i)=>x!==this.down[i])){
      // Positive IDs belong to mouse, keyboard and Web MIDI keys. Host note
      // highlights never send a duplicate note or release to the plug-in.
      for(const note of this.down)s.playing.delete(-1-note)
      for(const note of pressed)s.playing.set(-1-note,note)
      this.down=pressed;s.notify()
     }
     this.meter=m.meter;this.load=m.load;this.visual=m.visual&&Float32Array.from(m.visual)
     if(m.scope)this.osc.set(m.scope)
     const selected=m.layer===this.probeGroup&&m.node===this.probeUnit
     this.probe=selected&&m.probe?Float32Array.from(m.probe):undefined
     this.settings=selected&&m.settings&&m.settings.some((x:number)=>x!==0)?Float32Array.from(m.settings):undefined
    }else if(m.type==='busy'){this.pressed.delete(m.id);this.onReject(m.id)}
    else if(m.type==='previewEnd'){this.audition=false;this.onPreviewEnd()}
    else if(m.type==='error'){this.tables.reset();this.onIssue('宿主未应用本次修改 · '+m.message)}
   }catch(error){s.error(error)}
  })
  send({type:'ready'})
 }
 override update(plan:Plan,b:Bank|null){
  const s=this.studio,p=plan.patch,prev=this.lastPatch
  this.plan=plan;this.bank=b
  if(!s?.clip||!b||!this.started)return
  const newBank=b!==this.sentBank
  if(!newBank&&prev){
   const onlyGlobal=(Object.keys(p) as (keyof Patch)[]).every(k=>p[k]===prev[k]||hostKeys.some(h=>h===k))
   if(onlyGlobal){
    const values=Object.fromEntries(hostKeys.filter(k=>p[k]!==prev[k]).map(k=>[k,p[k]]))
    if(Object.keys(values).length)send({type:'params',values})
    this.lastPatch=p
    return
   }
  }
  const data=program(p,s.factory,plan,this.tables)
  send({type:'patch',keep:!newBank||b.token===this.sentBank?.token,
   data:newBank?{...data,material:material(s.clip,b)}:data})
  this.lastPatch=p;this.sentBank=b
  this.observe(this.probeGroup,this.probeUnit)
 }
 override observe(group='',unit=''){
  super.observe(group,unit)
  if(this.live)send({type:'probe',group,unit})
 }
 override async enable(){if(this.muted){this.muted=false;send({type:'mute',value:false});this.onStatus()}}
 override async toggle(){this.muted=!this.muted;send({type:'mute',value:this.muted});this.onStatus()}
 override async press(id:number,note:number,velocity:number){
  this.pressed.add(id);if(this.muted)await this.enable()
  if(this.pressed.has(id))send({type:'on',id,note,velocity})
 }
 override release(id:number){if(this.pressed.delete(id))send({type:'off',id})}
 override seek(value:number){send({type:'params',values:{position:value}})}
 override bend(value:number){send({type:'bend',value})}
 override kill(){this.pressed.clear();this.stopPreview();send({type:'kill'})}
 override playPCM(c:Clip,r?:Float32Array){
  this.audition=true
  send({type:'preview',rate:c.rate,left:encodeFloats(c.pcm),right:r&&encodeFloats(r)})
 }
 override stopPreview(){
  if(!this.audition)return
  this.audition=false;send({type:'stopPreview'});this.onPreviewEnd()
 }
}
