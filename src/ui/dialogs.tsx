import {releaseFor} from '../dsp/grid'
import {useEffect,useState,useRef} from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import {Check,AudioLines,CornerDownRight,ArrowRight,ArrowLeftRight,Music2,Plus,Save,Download,SlidersHorizontal,Power,CheckCircle,FolderOpen,Trash2,Scissors,Play,Pause,Radio,Upload,RotateCcw,FileAudio,Copy,GitFork} from 'lucide-preact'
import {S} from './studio'
import {Modal,Select,Knob,Slider,IconButton,Switch,NumberField,useFrame,useCanvas,setup,pct,ms,round,signed,type Opt} from './controls'
import {shapeOptions,LfoGraph} from './editor'
import {randomSmoothing} from './curve'
import {kindOptions,groups} from './workbench'
import {cut} from '../platform/audio'
import {hz,noteName,partialName,MAX_FREE,MAX_HARMONICS,MAX_GROUPS,clamp,gainToDb,dbToGain,includes,colors,type Group,type ClipKey,type FilterType,type RouteKind,uid} from '../dsp/model'
import {library} from '../dsp/presets'
import {materials} from '../dsp/material'
import {selected} from '../dsp/graph'
export function Field({label,children}:{label:string;children:ComponentChildren}){return <div class="field"><span>{label}</span>{children}</div>}
function Err(){
 if(!S.toast||!S.issue)return null
 return <div role="alert" class="warning-box">{S.toast}</div>
}
function Confirm({text,doIt,disabled=false,danger=false}:{text:string;doIt:()=>void;disabled?:boolean;danger?:boolean}){
 return <><Err/><div class="modal-actions">
  <button class="action" onClick={()=>S.close()}>取消</button>
  <button disabled={disabled} class={'action '+(danger?'danger':'primary')} onClick={doIt}>{text}</button>
 </div></>
}
function Scope({split=false}:{split?:boolean}){
 const {p,g}=S
 const [name,setName]=useState(split?'分层 '+(p.groups.length+1):g.name),[color,setColor]=useState(g.color)
 const [lo,setLo]=useState(Math.min(p.limit,g.lo)),[hi,setHi]=useState(Math.min(p.limit,split?g.lo+2:g.hi))
 const [mode,setMode]=useState<FilterType>(split?(S.selection.length?'custom':'all'):g.filter)
 const [free,setFree]=useState(!split&&g.free)
 const [ids,setIds]=useState(split?S.selection:g.ids),[exclude,setExclude]=useState(split?[]:g.exclude)
 const [copy,setCopy]=useState(false)
 const next={...g,lo,hi,filter:mode,ids,free,exclude}
 const target=p.partials.filter(a=>includes(next,a.id)&&(!split||includes(g,a.id))).map(a=>a.id)
 const finish=()=>{
  if(split){S.newGroup(copy?'copy':'split',target,name);return}
  S.edit(g=>{Object.assign(g,{name:name.trim()||'分音组',color,lo,hi,filter:mode,ids,free,exclude})})
  S.close()
 }
 return <Modal title={split?'拆出或叠加分音':'分音组设置'}>
  <Field label="组名"><input class="text-input" value={name} onInput={e=>setName(e.currentTarget.value)} maxLength={22}/></Field>
  {!split&&<div class="row swatches">{colors.map((c,i)=><button class={color===i?'swatch current':'swatch'} aria-label={'组颜色 '+(i+1)} style={{background:c}} onClick={()=>setColor(i)}>{color===i&&<Check size={14}/>}</button>)}</div>}
  <div class="grid2">
   <Field label="选择规则"><Select title="分音选择规则" value={mode} options={[['all','连续范围'],['odd','仅奇次谐波'],['even','仅偶次谐波'],['custom','自选分音']]} set={setMode}/></Field>
   {split?<Field label="操作"><Select title="建组方式" value={copy?1:0} options={[[0,'拆出 · 原组移除'],[1,'叠加 · 原组保留']]} set={v=>setCopy(v===1)}/></Field>:<Field label="自由分音"><label class="check-label"><input type="checkbox" checked={free} disabled={mode==='custom'} onChange={e=>setFree(e.currentTarget.checked)}/>包含自由分音</label></Field>}
  </div>
  {mode==='custom'?<>
   <div class="row between"><span class="hint">点击编号增减分音</span><div class="row"><button class="mini" onClick={()=>{setIds(S.selection);setExclude([])}}>使用框选</button>
   <button class="mini" onClick={()=>{setIds(p.partials.map(a=>a.id));setExclude([])}}>全选</button><button class="mini" onClick={()=>{setIds([]);setExclude([])}}>清空</button></div></div>
   <div class="bits">{p.partials.map(a=><button disabled={split&&!includes(g,a.id)} class={'mini'+(target.includes(a.id)?' on':'')} onClick={()=>{setExclude(exclude.filter(v=>v!==a.id));setIds(ids.includes(a.id)?ids.filter(v=>v!==a.id):[...ids,a.id])}}>{partialName(a.id)}</button>)}</div>
  </>:<>
   <div class="grid2"><Slider label="起点" min={1} max={p.limit} step={1} format={partialName} value={lo} set={v=>{setLo(v);if(v>hi)setHi(v)}}/><Slider label="终点" min={1} max={p.limit} step={1} format={partialName} value={hi} set={v=>{setHi(v);if(v<lo)setLo(v)}}/></div>
   {!split&&<div class="row"><button class="mini" onClick={()=>{setLo(1);setHi(p.limit);setMode('all');setFree(true);setExclude([])}}>全频</button>
    {exclude.length>0&&<button class="mini" onClick={()=>setExclude([])}>恢复已拆出的 {exclude.length} 根</button>}</div>}
  </>}
  <div class="hint">{split?'来源 · '+g.name+'　':''}选中 {target.length} 根{!split&&hi===p.limit?'，保存后上限跟随总谐波数':''}</div>
  <Confirm disabled={!target.length&&split} text={split?(copy?'新建叠加组':'拆到新组'):'应用'} doIt={()=>{
   if(!split&&hi===p.limit){S.edit(g=>{Object.assign(g,{name:name.trim()||'分音组',color,lo,hi:512,filter:mode,ids,free,exclude})});S.close()}
   else finish()
  }}/>
 </Modal>
}
function SourceDetail(){
 const {p}=S,current=p.partials.find(a=>a.id===S.focused)??p.partials[0]
 const [id,setId]=useState(current.id)
 const [free,setFree]=useState(S.focused===0)
 const [freq,setFreq]=useState(free?137:round(current.ratio*hz(p.ref),3)),[level,setLevel]=useState(free?-16:round(gainToDb(current.amp),2)),[phase,setPhase]=useState(free?0:current.phase)
 const pick=(v:number)=>{
  setFree(v===0);setId(v)
  const a=p.partials.find(a=>a.id===v)
  setFreq(a?round(a.ratio*hz(p.ref),3):137);setLevel(a?round(gainToDb(a.amp),2):-16);setPhase(a?a.phase:0)
 }
 const submit=()=>{
  let tag=id
  if(free){
   tag=513
   while(p.partials.some(a=>a.id===tag))tag++
   if(tag>512+MAX_FREE){S.message('自由分音已达到上限',true);return}
  }
  S.mutate(p=>{
   const a={id:tag,ratio:freq/hz(p.ref),amp:dbToGain(level),phase}
   if(free){p.partials.push(a);const g=p.groups.find(g=>g.id===S.g.id)!;g.free=true;if(g.filter==='custom')g.ids.push(tag)}
   else {const target=p.partials.find(x=>x.id===tag)!;if(target.ratio!==a.ratio)delete target.anchor;Object.assign(target,a)}
  },'',true)
  S.focused=tag;S.rangeStart=Math.max(0,S.p.partials.findIndex(a=>a.id===tag)-Math.floor(S.columns/2));S.close()
 }
 const remove=()=>{
  S.mutate(p=>{
   p.partials=p.partials.filter(a=>a.id!==id)
   for(const g of p.groups){g.ids=g.ids.filter(i=>i!==id);g.exclude=g.exclude.filter(i=>i!==id)}
   for(const r of p.routes){
    for(const k in r.edits)if(k.split('_').includes(String(id)))delete r.edits[k]
    if(r.single===id)r.single=1
   }
  },'',true)
  S.focused=1;S.close()
 }
 return <Modal title="分音详情">
  <Select title="编辑的分音" value={free?0:id} options={[[0,'＋ 新增自由分音'],...p.partials.map(a=>[a.id,partialName(a.id)+' · '+round(a.ratio*hz(p.ref),2)+' Hz'] as Opt<number>)]} set={pick}/>
  <div class="grid2">
   <Field label={'参考键频率 Hz · '+noteName(p.ref)}><input type="number" class="text-input" step=".01" value={freq} onInput={e=>setFreq(e.currentTarget.valueAsNumber)}/></Field>
   <Field label="相对基频倍数"><input type="number" class="text-input" value={round(freq/hz(p.ref),5)} step=".001" onInput={e=>setFreq(round(e.currentTarget.valueAsNumber*hz(p.ref),4))}/></Field>
   <Field label="振幅 dB"><input type="number" class="text-input" value={level} step=".1" onInput={e=>setLevel(e.currentTarget.valueAsNumber)}/></Field>
   <Field label="初相位 °"><input type="number" class="text-input" value={phase} step="1" onInput={e=>setPhase(e.currentTarget.valueAsNumber)}/></Field>
  </div>
  <div class="hint">频率保留任意倍数，换键时整体移调。自由分音标为 F，既有 H 编号不会随移频变化。</div>
  {!free&&<div class="row">{id>512?<button class="action danger" onClick={remove}>删除本根</button>:<button class="action" onClick={()=>setFreq(round(id*hz(p.ref),3))}>回到整数倍</button>}<button class="action" onClick={()=>pick(0)}>新增自由分音</button></div>}
  <Confirm text={free?'添加分音':'应用'} disabled={!Number.isFinite(freq+phase+level)||freq<=0||freq>24000||Math.abs(phase)>360||level>6||level< -96} doIt={submit}/>
 </Modal>
}
function ImportAudio(){
 const {file,buffer}=S.importing!
 const [mode,setMode]=useState<'mix'|'left'|'right'>('mix'),[a,setA]=useState(0),[b,setB]=useState(Math.min(5,buffer.duration))
 const [automatic,setAuto]=useState(true)
 const span=buffer.duration
 const ref=useCanvas(canvas=>{
  const {ctx:c,w,h}=setup(canvas)
  const s=buffer.getChannelData(0),r=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1))
  const step=s.length/w
  c.strokeStyle='#687784';c.beginPath()
  for(let x=0;x<w;x++){
   let mn=0,mx=0
   for(let j=Math.floor(step*x);j<Math.min(s.length,Math.floor(step*(x+1)));j+=Math.max(1,Math.floor(step/300))){
    const v=mode==='left'?s[j]:mode==='right'?r[j]:(s[j]+r[j])*.5
    mn=Math.min(mn,v);mx=Math.max(mx,v)
   }
   c.moveTo(x,h/2+h*.46*mn);c.lineTo(x,h/2+h*.46*mx+.5)
  }
  c.stroke()
  const x=a/span*w,x2=b/span*w
  c.fillStyle='#ffae7423';c.fillRect(x,0,x2-x,h)
  c.fillStyle='#ffb276';c.fillRect(x,0,2,h);c.fillRect(x2-2,0,2,h)
 },[buffer,mode,a,b])
 const minimum=Math.min(.01,span)
 const shift=(val:number)=>{
  const start=clamp(val,0,span-minimum)
  setB(Math.min(span,start+(b-a)));setA(start)
 }
 const select=(e:PointerEvent)=>{
  e.preventDefault()
  const el=ref.current!,box=el.getBoundingClientRect()
  const pos=(e:PointerEvent)=>clamp((e.clientX-box.left)/box.width)*span
  const first=clamp(pos(e),0,span-minimum)
  const move=(ev:PointerEvent)=>{
   const x=pos(ev),start=x<first?Math.max(x,first-5):first
   const end=x<first?first:Math.min(x,first+5)
   setA(start);setB(Math.min(span,Math.max(start+minimum,end)))
  }
  el.setPointerCapture(e.pointerId);shift(first)
  el.addEventListener('pointermove',move);el.addEventListener('lostpointercapture',()=>el.removeEventListener('pointermove',move),{once:true})
 }
 const sample=()=>cut(buffer,file.name,mode,a,b)
 return <Modal title="导入 B · 选择分析片段" wide>
  <div class="row between"><b class="ellip">{file.name}</b><span class="num">{round(span,3)} s　{buffer.numberOfChannels} ch</span></div>
  <div class="well import-graph"><canvas ref={ref} onPointerDown={e=>select(e)}/></div>
  <div class="grid2">
   <Field label="起点（秒）"><input class="text-input" type="number" min="0" max={span} step=".01" value={round(a,4)} onChange={e=>shift(e.currentTarget.valueAsNumber||0)}/></Field>
   <Field label="终点（秒）"><input class="text-input" type="number" step=".01" value={round(b,4)} onChange={e=>setB(clamp(e.currentTarget.valueAsNumber||span,a+minimum,Math.min(span,a+5)))}/></Field>
   <Field label="声道"><Select value={mode} title="分析声道" set={setMode} options={[['mix','左右合并'],['left','左声道'],['right','右声道']]} disabled={buffer.numberOfChannels===1}/></Field>
   <Field label="参考音高"><Select value={automatic?1:0} title="根音估计" set={v=>setAuto(v===1)} options={[[1,'按稳定分音估计'],[0,'保留 '+noteName(S.p.ref)]]}/></Field>
  </div>
  <div class="row between">
   <button class="action" onClick={async()=>{try{if(S.preview==='trim'){S.stopPreview();return}await S.audio.enable();S.audio.playPCM(sample());S.preview='trim';S.notify()}catch(e){S.error(e)}}}>{S.preview==='trim'?'停止':'试听片段'}</button>
   <span class="hint">拖动框选，最多 5 秒 · 已选 {round(b-a,3)} 秒</span>
  </div>
  <Confirm text="分析并载入" disabled={!(b>a)} doIt={()=>S.switchB(sample(),automatic)}/>
 </Modal>
}

function NewLink(){
 const pairs=groups()
 const [kind,setKind]=useState<RouteKind|'partial'>('pm')
 const [to,setTo]=useState(S.g.id),[from,setFrom]=useState(pairs.find(([k])=>k!==S.g.id)?.[0]??S.g.id)
 const self=from===to&&kind!=='control'
 const info={pm:'逐根相位调制，深度用弧度表示。',fm:'线性调频，允许带符号的瞬时频率。',am:'音频速率振幅调制，保留原载波。',rm:'环形调制，深度控制干湿比。',audio:'接收另一组混合后的音频，送入本组推子前。',partial:'从源组接收经过处理的分音，替代目标组的 A/B 输入。两组独立发声。',control:'将 LFO、包络、宏或键盘信号送到目标参数。'}
 return <Modal title="建立跨组连接">
  <Field label="连接类型"><Select title="新路由类型" value={kind} options={[[ 'partial','分音发送'],['audio','音频发送'],['control','控制信号'],...kindOptions.slice(0,4)]} set={setKind}/></Field>
  <div class="grid2">
   <Field label="来源组"><Select title="新路由来源" value={from} set={setFrom} options={pairs}/></Field>
   <Field label="目标组"><Select title="新路由目标" value={to} set={setTo} options={pairs}/></Field>
  </div>
  <div class="hint">{info[kind]}</div>
  {self&&<div class="warning-box">请选择两个不同的组。实时预览不接入反馈环。</div>}
  {pairs.length<2&&<button class="action" onClick={()=>{const target=to;S.newGroup('new',[],'调制源');const id=S.g.id;S.edit(g=>{g.output=false});S.dialog='addRoute';S.selected=target;setFrom(id);S.notify()}}>新增只发送的调制组</button>}
  <Confirm text="建立连接" disabled={self} doIt={()=>S.connect(from,to,kind)}/>
 </Modal>
}
function ExportWav(){
 const [sr,setSr]=useState(48000),[midi,setMidi]=useState(S.lastMidi),[t,setTime]=useState(3)
 const length=t+Math.max(...S.p.groups.map(releaseFor))+.03
 return <Modal title="离线导出 WAV">
  <div class="grid2">
   <Field label="演奏音高"><Select title="导出音符" value={midi} options={Array.from({length:128},(_,m)=>[m,noteName(m)+' · '+round(hz(m),1)+' Hz'])} set={setMidi}/></Field>
   <Field label="采样率"><Select title="导出采样率" value={sr} options={[[44100,'44.1 kHz'],[48000,'48 kHz'],[96000,'96 kHz']]} set={setSr}/></Field>
  </div>
  <Slider label="按住时间" min={.1} max={12} step={.05} value={t} set={setTime} unit=" s"/>
  <div class="hint">按当前音色导出一个音符，含包络释放约 {round(length,2)} 秒。{S.plan.hasTail?'效果尾音会继续渲染到衰减结束。':''}24 位立体声 PCM，无自动归一化。离线使用完整路由。</div>
  {S.exportProgress>=0&&<progress value={S.exportProgress} max={1}/>}
  <Confirm text={S.exportProgress<0?'导出音符':'正在导出 '+pct(S.exportProgress)} disabled={S.exportProgress>=0||!S.bank} doIt={()=>S.bounce(midi,t,sr)}/>
 </Modal>
}
function Master(){
 const l=S.p.master
 const set=(f:Partial<typeof l>)=>S.mutate(p=>{Object.assign(p.master,f)},'masterLfo'+Object.keys(f)[0])
 return <Modal title="主 Morph · 全局 LFO">
  <div class="row between"><div class="row"><Switch name="全局变形" active={l.active} toggle={()=>set({active:!l.active})}/><span>自动变形</span></div>
   <Select value={l.shape} set={s=>set({shape:s})} options={shapeOptions} title="全局波形"/></div>
  <div class="master-lfo"><LfoGraph o={l} set={set}/></div>
  <div class="knob-row">
   <Knob label="速率" min={.02} max={20} step={.01} log value={l.rate} unit=" Hz" set={v=>set({rate:v})}/>
   <Knob label="Morph 深度" min={-1} max={1} value={l.depth} format={pct} step={.01} set={v=>set({depth:v,active:true})}/>
   <Knob label="初相位" min={0} max={360} value={l.phase} step={1} unit="°" set={v=>set({phase:v})}/>
   {l.shape==='random'&&<Knob {...randomSmoothing(l,set)}/>}
  </div>
  <p class="hint">点击加点，按 Shift 微调，按 Alt 拖动弯曲。主旋钮是变形中心，组内固定的 Morph 不受这条 LFO 影响。</p>
  <div class="modal-actions"><button class="action" onClick={()=>set({depth:0})}>深度归零</button><button class="action primary" onClick={()=>S.close()}>完成</button></div>
 </Modal>
}
function VoiceLimit(){
 const presets=[1,2,3,4,6,8,10,12,16,20,24,32,48,64,96,128,256]
 const n=S.p.voices
 const [custom,setCustom]=useState(n>0&&!presets.includes(n))
 const [draft,setDraft]=useState(String(n||16))
 const valid=/^[1-9]\d*$/.test(draft)&&Number.isSafeInteger(Number(draft))
 const setLimit=(v:number)=>S.mutate(p=>{p.voices=v},'voices')
 return <Field label="复音上限 · 含尾音">
  <Select title="复音上限" value={custom?-1:n} options={[[0,'不限'],...presets.map(x=>[x,x+' 音'] as [number,string]),[-1,'自定义…']]} set={v=>{
   setCustom(v===-1)
   if(v===-1){setDraft(String(n||16));if(!n)setLimit(16)}
   else setLimit(v)
  }}/>
  {custom&&<><input class="text-input" type="text" inputMode="numeric" aria-label="自定义复音数" value={draft} onInput={e=>{
   const s=e.currentTarget.value.trim()
   setDraft(s)
   if(/^[1-9]\d*$/.test(s)&&Number.isSafeInteger(Number(s)))setLimit(Number(s))
  }}/>{!valid&&<span role="alert">请输入正整数，仍为 {n} 音</span>}</>}
 </Field>
}
function EngineSettings(){
 const {plan,p}=S
 const status=useRef<HTMLDivElement>(null)
 useFrame(()=>{if(status.current)status.current.innerText=S.audio.active?'当前 '+S.meter.notes+' 个声部 · '+S.meter.oscillators+' 个振荡器 · 渲染粗测 '+pct(S.audio.load)+(S.audio.threads>1?' · 欠载 '+S.audio.underruns+' 次':''):'按琴键自动启用实时引擎'},220)
 return <Modal title="音频引擎与复音">
  <div class="engine-stats"><b>{round(S.sr/1000)} kHz</b><span>{plan.size} 根分音</span><span>{plan.edges} 条连接</span><span>{PARTIA_PLUGIN?'原生 DSP · x64':S.audio.simd?'WASM SIMD 可用':'JS 路径'}</span></div>
  <div class="grid2">
   <VoiceLimit/>
   <Field label="固定过采样"><Select title="过采样" value={p.quality} options={[[1,'1× · 原始采样率'],[2,'2× · 低通降采样'],[4,'4× · 低通降采样']]} set={v=>S.mutate(p=>{p.quality=v as 1|2|4})}/></Field>
  </div>
  <div class="card-note">
   {PARTIA_PLUGIN?<div>由宿主调度音频线程与缓冲，声部在插件内合成。</div>:<div class="row between">实时渲染<Select title="渲染线程" value={S.audio.threads} options={[[1,'低延迟 · 单线程'],[2,'并行 · 2 个 Worker'],[4,'并行 · 4 个 Worker']]} set={n=>{
    try{S.audio.setThreads(n)}catch(e){S.error(e)}
   }}/></div>}
   {S.audio.threads>1&&<div class="row between">并行缓冲<Select title="并行缓冲" value={S.audio.depth} options={[3,4,6,8,12].map(n=>[n,round(n*384000/S.sr,1)+' ms'])} set={n=>{try{S.audio.setThreads(S.audio.threads,n)}catch(e){S.error(e)}}}/></div>}
   <Err/>
   <b>每 128 帧约 {round(128000/S.sr)} ms</b>
   {S.audio.threads>1&&<span>按琴键分配声部 · 如有欠载可调大缓冲</span>}
   <div>单音预估 {round(plan.estimate*.001,3)} ms · 缓冲约 {Math.ceil(plan.bytesPerVoice/1024)} KiB / 音</div>
   <div ref={status}/>
  </div>
  {(!p.voices||plan.estimate*p.voices>plan.budget)&&<div class="warning-box">高复音可能导致爆音或内存不足。遇到欠载时可调低复音，按 Esc 可全停。</div>}
  <div class="hint">只按你设的复音上限接收新音。降低上限会保留已有声部和尾音。预算按图估算，空闲按 1 音计。{PARTIA_PLUGIN?'DSP 显示本插件渲染用时占缓冲时长的比例。宿主可自动化 Morph、宏、输出电平、素材位置、播放速度和残差量。':'DSP 为渲染用时粗测，并行时取最忙线程。并行按琴键分配，会增加延迟，等尾音结束后可切换。'}</div>
  <div class="modal-actions"><button class="action" onClick={()=>S.stop()}>全停</button><button class="action primary" onClick={()=>S.close()}>完成</button></div>
 </Modal>
}
function SavePatch(){
 const [name,setName]=useState(S.p.name)
 return <Modal title="保存音色">
  <Field label="音色名称"><input class="text-input" value={name} maxLength={60} onInput={e=>setName(e.currentTarget.value)}/></Field>
  <p class="hint">.partia 包含手绘频谱、分组、调制路由和 B 音频片段。以后可以直接把它拖回合成器。</p>
  <Confirm text="下载音色文件" disabled={!name.trim()||!S.bank} doIt={()=>{S.mutate(p=>{p.name=name.trim()});S.close();S.save()}}/>
 </Modal>
}
export function Dialogs(){
 const {p,g}=S
 switch(S.dialog){
  case 'help':return <Modal title="PARTIA　·　演奏指南" wide>
   <div class="guide">
    <b>00　蓝图</b><p>拖节点标题移动，拖空白平移，滚轮缩放。拖动端口或依次点击两端接线。点线调整参数，右键断开。Delete 删除选中的组或连线。右键空白添加模块，拖模块跨组移动，按 Ctrl 拖动复制。分音线上松开模块会插到接收组首位。双击组标题进入组内节点。点组标题的箭头展开参数，紫色控制线可直连模块。拖端口到空白处新建组，Shift 点标题多选，Ctrl + D 复制。</p>
    <b>组内节点</b><p>拖节点到画布，再连接同色端口。振荡器的音频可以送到组输出，也可调制另一振荡器。点线调整深度，右键断线。振幅未接线时跟随按键门。选中节点后 Delete 删除，Ctrl+D 复制，Home 全览。带自定义节点图的文件需用 0.6 或更新版打开。</p>
    <b>01　演奏</b><p>点击琴键或按 A W S E D F T G Y H U J K。Z / X 切换八度。空格保持最近音符，Esc 全停。可在琴键区连接 MIDI。</p>
    <b>02　塑形</b><p>在 A 上拖动振幅、相位或频偏，右键擦除，Shift 框选。点击编号可编辑精确频率。旋钮纵向拖动、滚轮调整、双击复位、右键输入原值。Shift 拖动可微调。</p>
    <b>03　变形</b><p>拖入本地音频，截取最多 5 秒。原声与重构独立试听。拖 B 时间轴选帧，解除冻结让声音演化。主 Morph 控制手绘到音频的分音插值。参考键按 C4 = MIDI 60。</p>
    <b>04　分层</b><p>左栏选择组。A 和 B 共享素材，组内包络、LFO、模块和音量独立。叠加复制发声，拆出会从原组移除。M 只静音直达输出，组开关会停用发送。</p>
    <b>05　路由</b><p>在模块链拖放或用箭头重排。路由页可以发送分音、混音或调制信号。矩阵权重按百分比显示，逐分音 PM、FM、AM 与 RM 支持手改连接。</p>
    <b>分音 Phaser</b><p>插在分音源与加法振荡器之间。在右栏选择谐波编号、Hz 或八度。每个紫色端口都能同时接多条控制线，点线可精调深度。速度归零后可用偏移定位凹口。</p>
    <b>滤波与效果</b><p>将多模式滤波、参数均衡、立体声合唱或延迟插在橙色音频线上。它们按每个音符独立处理。可用跨组音频节点接收其他组再处理，导出 WAV 会保留效果尾音。</p>
    <b>波表与 Warp</b><p>波表振荡器默认为正弦。点右侧波形可手绘、导入或导出 WAV。紫线调制波表位置、频谱量与 Warp 量。烘焙按面板值处理，生成扫描表会写出 32 帧。加法振荡器的周期查表适用于直接输入的固定 A 谐波。</p>
    <b>齐奏与复音</b><p>选中加法或波表振荡器，在右栏选择两层以上的 Unison。可切换五种分布，点「逐层精调」独立编辑音高、声像、相位和增益。在顶栏预算中选择复音数、自定义或不限。渲染过载时请自行调低复音。并行渲染会增加缓冲。</p>
    <b>自由曲线</b><p>点 LFO 右上角放大，点击加点、拖动修改时间与数值，Shift 微调，Alt 上下拖弯曲，右键删除。画笔可连续手绘。手绘分音的骰子只随机当前参数，优先处理框选范围。</p>
    <b>06　保存</b><p>Ctrl + Z / Y 撤销与重做。Ctrl + S 保存音色，Ctrl + O 载入。导出 WAV 渲染当前音色的一个音符。关闭页面前请先保存。</p>
   </div>
   <div class="modal-actions"><button class="action" onClick={()=>S.open('licenses')}>开源许可</button><button class="action primary" onClick={()=>S.close()}>知道了</button></div>
  </Modal>
  case 'licenses':return <Modal title="开源组件与许可" wide><pre class="licenses">{LICENSES_TEXT}</pre></Modal>
  case 'library':return <Modal title="音色库" wide>
   <div class="library">{library.map((a,i)=><button class={'library-item'+(i===S.factory?' chosen':'')} onClick={()=>S.setPreset(i)}><span class="num">{String(i+1).padStart(2,'0')}</span><span><b>{a.name}</b><small>{a.desc}</small></span>{S.factory===i&&<Check/>}</button>)}</div>
   <div class="modal-actions"><button class="action" onClick={()=>S.patchInput?.click()}><FolderOpen/>打开本地音色</button></div>
  </Modal>
  case 'material':return <Modal title="B · 内置分析素材">
   <div class="material-list">{(Object.keys(materials) as ClipKey[]).map(key=><button class="library-item" onClick={()=>S.switchB(key)}>
    <AudioLines/><span><b>{materials[key].label}</b><small>{materials[key].name}　·　{noteName(materials[key].ref)}</small></span>
    {S.clip?.factory===key&&<Check/>}</button>)}</div>
   <button class="action" onClick={()=>S.clipInput?.click()}><Upload/>选择本地音频</button>
  </Modal>
  case 'engine':return <EngineSettings/>
  case 'midi':return <Modal title="MIDI 输入">
   <p class="hint">支持音符、力度、延音踏板和 ±2 半音弯音。仅在请求授权后连接输入设备。</p>
   {S.midi&&<Select title="MIDI 输入设备" value={S.midiIn} options={[[ '','不接收'],...Array.from(S.midi.inputs.values()).map(v=>[v.id,v.name||'MIDI 键盘'] as Opt<string>)]} set={id=>S.setMidi(id)}/>}
   {S.midi&&!S.midi.inputs.size&&<p>未检测到输入设备。可以直接使用电脑键盘演奏。</p>}
   <button class="action primary" onClick={()=>S.midiConnect()}><Radio/>{S.midi?'重新检测':'连接 MIDI 设备'}</button><Err/>
  </Modal>
  case 'alerts':return <Modal title={'删除「'+g.name+'」？'}><p class="hint">该组与相关连接将被移除，接收该组分音的组恢复到共享 A/B 输入。可以撤销。</p><Confirm text="删除组" danger doIt={()=>S.removeGroup()}/></Modal>
  case 'choose':return <Modal title="添加分音组">
   <div class="material-list">
    <button class="library-item" onClick={()=>S.newGroup('new',[],'分音组 '+(p.groups.length+1))}><Plus/><span><b>独立全频组</b><small>取共享 A/B，默认直接发声</small></span></button>
    <button class="library-item" onClick={()=>S.newGroup('copy')}><Copy/><span><b>叠加当前组</b><small>复制参数和输入连接，独立发声</small></span></button>
    <button class="library-item" onClick={()=>S.open('split')}><Scissors/><span><b>拆出选定范围</b><small>在原组移除，单独处理</small></span></button>
    <button class="library-item" onClick={()=>S.newGroup('branch')}><GitFork/><span><b>接收当前组分音</b><small>在发声器之前分出一条新链</small></span></button>
   </div>
  </Modal>
  case 'rename':return <SavePatch/>
  case 'scope':return <Scope/>
  case 'split':return <Scope split/>
  case 'free':return <SourceDetail/>
  case 'import':return S.importing?<ImportAudio/>:null
  case 'shape':return <Master/>
  case 'addRoute':return <NewLink/>
  case 'export':return <ExportWav/>
  default:return null
 }
}
