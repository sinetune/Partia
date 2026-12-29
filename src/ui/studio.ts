import {produce,setAutoFreeze} from 'immer'
import {useLayoutEffect,useReducer} from 'preact/hooks'
import {type Patch,type Placement,type Bank,type Clip,type ClipKey,type Group,type Route,type RouteKind,uid,group,route,includes,clamp,hz,MAX_GROUPS,MAX_ROUTES,shapePartials,MAX_HARMONICS} from '../dsp/model'
import {ensureGrid,type Grid} from '../dsp/grid'
import {library,preset} from '../dsp/presets'
import {materials} from '../dsp/material'
import {compile,type Plan,ordered} from '../dsp/graph'
import {JobQueue,BrowserAudio,decode,download} from '../platform/audio'
import {PluginAudio} from '../platform/plugin-audio'
import {validate} from '../dsp/file'
setAutoFreeze(true)
export type View='grid'|'blueprint'|'edit'|'stack'|'routes'
export type Dialog='help'|'export'|'audio'|'split'|'choose'|'free'|'midi'|'engine'|'addRoute'|'import'|'licenses'|'material'|'alerts'|'scope'|'library'|'rename'|'shape'|'dirty'|null
type Snapshot={p:Patch;clip?:Clip;token:string;factory:number;group:string}
export const blankMeter=()=>({notes:0,peakL:0,peakR:0,position:0,levels:{},oscillators:0,hot:false,note:-1,held:0,amount:0})
export class Studio {
 p=preset(0);factory=0;selected=this.p.groups[0].id
 audio=PARTIA_PLUGIN?new PluginAudio():new BrowserAudio();jobs=new JobQueue()
 start(){
  if(PARTIA_PLUGIN)(this.audio as PluginAudio).connect(this)
  else void this.prepare(false,true)
 }
 sr=48000
 plan:Plan=compile(this.p,this.sr,!!this.audio.simd,this.audio.threads)
 clip?:Clip;bank:Bank|null=null;token='alloy'
 view:View='blueprint';dialog:Dialog=null
 private soundIdentity=new WeakMap<Patch,object>()
 private soundKey(p:Patch){return this.soundIdentity.get(p)??p}
 history:Snapshot[]=[];redoStack:Snapshot[]=[]
 lastAction='';lastTime=0
 dirty=false;analyzing=false;toast='';issue=false;toastHandle=0
 exportProgress=-1;preview='';analysisEstimate:number|null=null;detected=0
 previewSerial=0
 focusCable=''
 gen=0;scheduled=0;mapTimer=0;lastRoute='';version=0
 clipInput?:HTMLInputElement;patchInput?:HTMLInputElement
 importing?:{file:File;buffer:AudioBuffer};alert=''
 playing=new Map<number,number>();pressed=new Map<string,number>();serial=100
 octave=3;lastMidi=57;latch=false;held?:number
 rangeStart=0;columns=32;focused=1;selection:number[]=[]
 midi?:MIDIAccess;midiIn='';midiNotes=new Map<number,number[]>();sustained=new Set<number>();pedal=false
 subs=new Set<()=>void>();audioError=''
 constructor(){
  this.audio.onRate=sr=>{this.sr=sr;this.recompile()}
  this.audio.onStatus=()=>this.notify()
  this.audio.onIssue=msg=>{this.audioError=msg;this.message(msg,true)}
  this.audio.onPreviewEnd=()=>{this.preview='';this.notify()}
  this.audio.onReject=id=>{
   this.playing.delete(id)
   if(this.held===id)this.held=undefined
   for(const [key,value] of this.pressed)if(value===id)this.pressed.delete(key)
   this.sustained.delete(id)
   this.message('已达到自定复音上限。可在「预算」中调高或选择不限。',true)
  }
 }
 get g(){return this.p.groups.find(g=>g.id===this.selected)??this.p.groups[0]}
 get link(){return this.p.routes.find(r=>r.id===this.lastRoute)??this.p.routes[0]}
 get meter(){return this.audio.meter}
 notify(){this.version++;for(const s of this.subs)s()}
 open(dialog:Dialog){this.dialog=dialog;this.notify()}
 message(s:string,warning=false){
  this.toast=s;this.issue=warning;clearTimeout(this.toastHandle)
  this.toastHandle=window.setTimeout(()=>{this.toast='';this.notify()},warning?5600:2600)
  this.notify()
 }
 error=(error:unknown)=>this.message(error instanceof Error?error.message:String(error),true)
 snapshot():Snapshot{return {p:this.p,clip:this.clip,token:this.token,factory:this.factory,group:this.selected}}
 remember(tag=''){
  const now=performance.now()
  if(!tag||this.lastAction!==tag||now-this.lastTime>480){
   this.history.push(this.snapshot())
   if(this.history.length>70)this.history.shift()
  }
  this.lastTime=now;this.lastAction=tag;this.redoStack=[];this.dirty=true
 }
 recover(undo:boolean){
  const from=undo?this.history:this.redoStack,to=undo?this.redoStack:this.history
  const item=from.pop();if(!item)return
  to.push(this.snapshot());this.lastAction='';this.dirty=true
  if(item.token===this.token&&this.soundKey(this.p)===this.soundKey(item.p)){
   this.p=item.p;this.selected=item.group;if(PARTIA_PLUGIN)this.schedule();this.notify()
  }else if(item.token===this.token&&item.p.partials===this.p.partials&&item.p.ref===this.p.ref){
   this.p=item.p;this.selected=item.group;this.factory=item.factory;this.schedule();this.notify()
  }else this.apply(item)
 }
 apply(s:Snapshot){
  this.p=s.p;this.selected=s.group;this.factory=s.factory
  this.lastMidi=s.p.ref;this.octave=clamp(Math.floor(s.p.ref/12)-1,0,6)
  this.selection=[];this.focused=1;this.rangeStart=0
  this.token=s.token;this.clip=s.clip
  this.dialog=null;this.notify();this.prepare(false,true)
 }
 private visualEdit(fn:(p:Patch)=>void){
  try{
   const next=produce(this.p,fn)
   if(next===this.p)return
   validate(next)
   this.remember()
   this.soundIdentity.set(next,this.soundKey(this.p))
   this.p=next;if(PARTIA_PLUGIN)this.schedule();this.notify()
  }catch(e){this.error(e)}
 }
 place(layout:Placement[]){
  this.visualEdit(p=>{p.layout=layout})
 }
 placeNodes(fn:(d:Grid)=>void){
  const id=this.g.id
  this.visualEdit(p=>{fn(ensureGrid(p.groups.find(g=>g.id===id)!))})
 }
 recompile(){
  this.plan=compile(this.p,this.sr,!PARTIA_PLUGIN&&!!this.audio.simd,this.audio.threads)
  this.audio.update(this.plan,this.bank)
  this.notify()
 }
 schedule(){
  if(!this.scheduled)this.scheduled=requestAnimationFrame(()=>{this.scheduled=0;this.recompile()})
 }
 mutate(recipe:(p:Patch)=>unknown,tag='',repair=false){
  try{
   const next=produce(this.p,d=>{recipe(d)})
   if(next===this.p)return
   validate(next)
   this.remember(tag)
   this.p=next
   if(!this.p.groups.some(g=>g.id===this.selected))this.selected=this.p.groups[0].id
   if(repair){
    clearTimeout(this.mapTimer)
    if(!this.bank||next.partials.length+1!==this.bank.stride)this.prepare(false,true)
    else this.mapTimer=window.setTimeout(()=>this.prepare(false,false),150)
   }
   this.schedule();this.notify()
  }catch(e){this.error(e)}
 }
 edit(fn:(g:Group,p:Patch)=>unknown,tag=''){
  const id=this.g.id
  this.mutate(p=>{fn(p.groups.find(g=>g.id===id)!,p)},tag?tag+id:'')
 }
 editRoute(id:string,fn:(r:Route)=>unknown,tag=''){
  this.mutate(p=>{fn(p.routes.find(r=>r.id===id)!)},tag?tag+id:'')
 }
 async prepare(auto=false,blockChange=true){
  const token=this.token,id=++this.gen;clearTimeout(this.mapTimer)
  if(blockChange){this.bank=null;this.analyzing=true;this.schedule();this.notify()}
  try{
   const m=await this.jobs.run({type:'material',token,key:this.clip?.factory??token,clip:this.clip,ref:this.p.ref,auto,partials:this.p.partials})
   if(id!==this.gen)return
   this.bank=m.bank;this.clip=m.clip;this.analysisEstimate=m.estimate;this.detected=m.detected
   if(auto)this.p=produce(this.p,p=>{p.ref=m.ref})
   this.recompile()
  }catch(e){if(id===this.gen)this.error(e)}
  finally{if(id===this.gen){this.analyzing=false;this.notify()}}
 }
 setPreset(n:number){
  this.remember();this.stop()
  const i=(n+library.length)%library.length,p=preset(i)
  this.apply({p,token:library[i].clip,group:p.groups[0].id,factory:i})
  this.lastMidi=p.ref;this.octave=clamp(Math.floor(p.ref/12)-1,0,6)
  this.dirty=false;this.notify()
 }
 switchB(c:Clip|ClipKey,auto=false){
  this.remember();this.stopPreview()
  this.token=typeof c==='string'?c:'user-'+uid()
  this.clip=typeof c==='string'?undefined:c
  this.p=produce(this.p,p=>{
   if(typeof c==='string')p.ref=materials[c].ref
   p.position=typeof c==='string'?.14:0;p.frozen=typeof c==='string';p.loop=true;p.speed=1
  })
  this.dialog=null;this.importing=undefined
  this.prepare(auto,true)
 }
 async file(file:File){
  try{
   if(file.name.toLowerCase().endsWith('.partia')){
    if(file.size>65e6)throw Error('音色文件过大')
    const {patch,clip}=await this.jobs.run({type:'open',file:new Uint8Array(await file.arrayBuffer())})
    this.remember();this.stop();this.apply({p:patch,clip:clip,token:'file-'+uid(),factory:-1,group:patch.groups[0].id})
    this.dirty=false;this.lastMidi=patch.ref;this.message('音色已载入')
   }else{
    this.stopPreview()
    const buffer=await decode(file)
    this.importing={buffer,file};this.open('import')
   }
  }catch(e){this.error(e)}
 }
 async save(){
  if(!this.clip||!this.bank){this.message('请等 B 声源分析完成',true);return}
  try{
   const p=this.p
   const {file}=await this.jobs.run({type:'save',patch:p,clip:this.clip})
   download(file,p.name+'.partia')
   if(this.p===p)this.dirty=false
   this.message('已生成音色文件，含 B 素材与所有路由')
  }catch(e){this.error(e)}
 }
 async bounce(midi:number,time:number,sr:number){
  if(this.exportProgress>=0)return
  this.exportProgress=0;this.notify()
  const p=this.p
  try{
   const {bytes}=await this.jobs.run({type:'render',wav:true,patch:p,bank:this.bank,hold:time,midi,sr,tail:true,simd:this.audio.simd},t=>{this.exportProgress=t;this.notify()})
   download(bytes,p.name+' - '+midi+' - '+sr+'.wav','audio/wav')
   this.message('已生成 24 位立体声 WAV');if(this.dialog==='export')this.dialog=null
  }catch(e){this.error(e)}
  finally{this.exportProgress=-1;this.notify()}
 }
 async listen(which:'original'|'resynth'){
  const was=this.preview;this.stopPreview()
  if(was===which||!this.clip||!this.bank)return
  const serial=++this.previewSerial,clip=this.clip
  this.preview=which;this.notify()
  try{
   await this.audio.enable()
   if(serial!==this.previewSerial)return
   if(which==='original'){
    let pk=0
    for(const x of clip.pcm)pk=Math.max(pk,Math.abs(x))
    this.audio.playPCM({...clip,pcm:clip.pcm.map(x=>x*.32/Math.max(.005,pk))})
   }else{
    const p=preset(8)
    p.limit=this.p.limit;p.partials=this.p.partials;p.ref=this.p.ref
    p.frozen=false;p.morph=1;p.loop=false;p.position=0;p.noise=1;p.level=-5
    p.groups[0].env={a:.003,d:.03,s:1,r:.02}
    const {L,R}=await this.jobs.run({type:'render',wav:false,patch:p,bank:this.bank,hold:this.bank.duration,midi:p.ref,sr:clip.rate,tail:false})
    if(serial!==this.previewSerial)return
    let peak=0
    for(const n of L)peak=Math.max(peak,Math.abs(n))
    const scale=.32/Math.max(.005,peak)
    for(let n=0;n<L.length;n++){L[n]*=scale;R[n]*=scale}
    this.audio.playPCM({name:'B',rate:clip.rate,pcm:L},R)
   }
  }catch(e){this.stopPreview();this.error(e)}
 }
 stopPreview(){this.previewSerial++;this.preview='';this.audio.stopPreview();this.notify()}
 freeze(){
  const current=this.meter.position
  this.mutate(p=>{if(!p.frozen&&this.meter.notes)p.position=current;p.frozen=!p.frozen})
 }
 resize(limit:number){
  this.mutate(p=>{
   const old=p.partials.slice(0,p.limit)
   const extra=p.partials.slice(p.limit)
   p.partials=shapePartials('saw',limit).map((a,i)=>old[i]??a).concat(extra)
   p.limit=limit
  },'',true)
  this.rangeStart=0;this.focused=1;this.selection=[];this.notify()
 }
 chooseGroup(id:string){this.selected=id;this.selection=[];this.notify()}
 newGroup(mode:'new'|'copy'|'split'|'branch',ids:number[]=[],newName?:string){
  if(this.p.groups.length>=MAX_GROUPS){this.message('原型最多 8 个分音组',true);return}
  const base=this.g,n=this.p.groups.length
  const clone=structuredClone(base)
  const added=mode==='new'||mode==='branch'?group('组 '+(n+1),1,512,n):clone
  added.id=uid();added.name=newName||base.name+(mode==='split'?' 分层':mode==='copy'?' 副本':mode==='branch'?' 发送':' 新组')
  added.color=[0,1,2,3,4,5,6,7].find(c=>!this.p.groups.some(g=>g.color===c))??n
  if(mode==='branch')added.source=base.id
  if(mode==='new'||mode==='branch')added.noise=0
  if(ids.length){
   added.rankIds=base.rankIds?.slice()??this.p.partials.filter(x=>includes(base,x.id)).map(x=>x.id)
   added.filter='custom';added.ids=ids;added.exclude=[]}
  if(mode==='copy'||mode==='split')added.noise=0
  const local=this.p.routes.filter(x=>x.to===base.id)
  if((mode==='split'||mode==='copy')&&local.length+this.p.routes.length>MAX_ROUTES){this.message('复制会超过原型的 16 条组间路由',true);return}
  this.mutate(p=>{
   if(mode==='split'){
    const old=p.groups.find(g=>g.id===base.id)!
    old.rankIds=added.rankIds?.slice();old.exclude=Array.from(new Set([...old.exclude,...ids]))
   }
   p.groups.push(added)
   if(mode==='split'||mode==='copy'){
    const remap=new Map(local.map(r=>[r.id,uid()]))
    for(const l of local)p.routes.push({...l,id:remap.get(l.id)!,to:added.id,from:l.from===base.id?added.id:l.from,path:remap.get(l.path)??l.path})
   }
  })
  if(this.p.groups.some(g=>g.id===added.id)){this.dialog=null;this.chooseGroup(added.id)}
 }
 removeGroup(ids=[this.g.id]){
  const drop=new Set(ids)
  if(this.p.groups.every(g=>drop.has(g.id))){this.message('请至少保留一个分音组。需要从空白开始时，可清空组内节点。',true);return}
  this.mutate(p=>{
   p.groups=p.groups.filter(g=>!drop.has(g.id))
   for(const g of p.groups)if(drop.has(g.source))g.source=''
   if(p.layout)p.layout=p.layout.filter(n=>!drop.has(n.key.slice(2)))
   const removed=p.routes.filter(r=>drop.has(r.to)||drop.has(r.from)).map(r=>r.id)
   p.routes=p.routes.filter(r=>!removed.includes(r.id)&&!removed.includes(r.path))
  })
  this.close()
 }
 connect(from:string,to:string,kind:RouteKind|'partial'){
  if(kind==='partial'){
   const g=this.p.groups.find(g=>g.id===to)!
   this.mutate(p=>{p.groups.find(g=>g.id===to)!.source=from})
   if(this.p.groups.find(x=>x.id===to)!.source===from){this.selected=to
    if(this.view==='blueprint')this.focusCable='src:'+to
    else this.view='stack'
    this.close()}
   return
  }
  if(this.p.routes.length>=MAX_ROUTES){this.message('原型最多 16 条路由',true);return}
  const r=route(from,to,kind)
  const source=this.p.groups.find(g=>g.id===from)!
  r.single=this.p.partials.find(a=>includes(source,a.id))?.id??1
  this.mutate(p=>{p.routes.push(r)})
  if(this.p.routes.some(x=>x.id===r.id)){
   this.lastRoute=r.id;this.selected=to
   if(this.view==='blueprint')this.focusCable='r:'+r.id
   else this.view='routes'
   this.close()
  }
 }
 close(){if(this.focused===0)this.focused=1;if(this.preview==='trim')this.stopPreview();this.dialog=null;this.importing=undefined;this.notify()}
 press(key:string,note:number,vel=.86){
  if(this.pressed.has(key))return
  if(this.preview)this.stopPreview()
  const id=this.serial++
  this.lastMidi=note
  this.pressed.set(key,id)
  this.playing.set(id,note)
  void this.audio.press(id,note,vel).catch(this.error)
  this.notify()
 }
 up(key:string){
  const id=this.pressed.get(key);if(id===undefined)return
  this.pressed.delete(key)
  if(this.pedal&&key.startsWith('m:')){this.sustained.add(id);return}
  this.audio.release(id);this.playing.delete(id);this.notify()
 }
 toggleHold(){
  if(this.held!==undefined){this.up('hold');this.held=undefined}
  else{this.press('hold',this.lastMidi);this.held=this.pressed.get('hold')}
  this.notify()
 }
 releaseKeys(){
  for(const key of Array.from(this.pressed.keys()))if(key!=='hold'&&!key.startsWith('m:'))this.up(key)
 }
 stop(){
  this.audio.kill();this.previewSerial++;this.preview='';this.pressed.clear();this.midiNotes.clear()
  this.sustained.clear();this.pedal=false;this.playing.clear();this.held=undefined;this.notify()
 }
 async midiConnect(){
  try{
   if(!navigator.requestMIDIAccess)throw Error('该浏览器不支持 Web MIDI')
   this.midi=await navigator.requestMIDIAccess({sysex:false})
   this.midi.onstatechange=()=>{this.notify()}
   this.setMidi(Array.from(this.midi.inputs.keys())[0]??'')
  }catch(e){this.error(e)}
 }
 setMidi(id:string){
  this.stop()
  this.midiIn=id
  this.midi?.inputs.forEach((device,k)=>{
   device.onmidimessage=id===k?(e:MIDIMessageEvent)=>{
    if(!e.data)return
    const [a,n,v]=e.data,cmd=a&240
    const qid=(a&15)*128+n
    if(cmd===144&&v){
     const list=this.midiNotes.get(qid)??[],no=this.serial++
     list.push(no);this.midiNotes.set(qid,list);this.press('m:'+no,n,v/127)
    }else if(cmd===128||cmd===144){
     const no=this.midiNotes.get(qid)?.shift()
     if(no!==undefined)this.up('m:'+no)
    }else if(cmd===224)this.audio.bend(2*((v*128+n)/8192-1))
    else if(cmd===176&&n===64){
     this.pedal=v>=64
     if(!this.pedal){this.sustained.forEach(id=>{this.audio.release(id);this.playing.delete(id)});this.sustained.clear();this.notify()}
    }else if(cmd===176&&(n===120||n===123))this.stop()
   }:null
  })
  this.notify()
 }
}
export const S=new Studio()
export function useStudio(){
 const [,tick]=useReducer((n:number,_:number)=>n+1,0)
 useLayoutEffect(()=>{const repaint=()=>tick(0);S.subs.add(repaint);return ()=>{S.subs.delete(repaint)}},[])
 return S
}
