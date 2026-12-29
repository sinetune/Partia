import {useEffect,useRef,useState} from 'preact/hooks'
import {Boxes,Workflow,Activity,AudioLines,ChevronDown,ChevronLeft,ChevronRight,CircleHelp,Download,FolderOpen,Save,Undo2,Redo2,Power,Plus,SlidersHorizontal,Layers,Network,Copy,CopyPlus,Scissors,Trash2,Settings2,OctagonX,Octagon,Volume2,Cpu,FileAudio,PenLine,Cable,GripVertical,Pin,Play,Square,Link2,Pause,Zap,PlusCircle,Split,ArrowUpDown,MoreHorizontal} from 'lucide-preact'
import {S,type View} from './studio'
import {library} from '../dsp/presets'
import {colors,clamp,includes,MAX_GROUPS,noteName,hz,gainToDb,type Group} from '../dsp/model'
import {Knob,IconButton,NumberField,Select,Slider,Switch,useFrame,useCanvas,setup,pct,round,signed,formatPan} from './controls'

function Logo(){
 return <div class="logo"><svg viewBox="0 0 38 34" width="38" height="34" fill="currentColor">
   <path d="M1 26.6 6.1 17v13L1 33zM9 12.3 14.2 3v23.7L9 29.8zM17.3 8.3 22.5 0v21.5l-5.2 3.1zM25.6 10.4 30.7 4v12.7l-5.1 3.1zM33.8 7.4 38 5v7.6l-4.2 2.5z"/>
 </svg><div><b>PARTIA</b><small>ADDITIVE SYNTH</small></div></div>
}
function Scope(){
 const canvas=useRef<HTMLCanvasElement>(null)
 const tag=useRef<HTMLSpanElement>(null)
 const [frequency,setFrequency]=useState(false)
 const data=useRef(new Uint8Array(1024))
 useFrame(()=>{
   if(!canvas.current||!tag.current)return
   const {ctx,w,h}=setup(canvas.current)
   const osc=S.audio.scope
   const on=S.audio.active&&osc&&(S.meter.notes||S.preview)
   tag.current.textContent=!on?'SPACE 试听':S.preview?'B':noteName(S.meter.note)+'  '+Math.round(hz(S.meter.note))+' Hz'
   ctx.strokeStyle='#34444d';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke()
   if(!on||!osc)return
   if(frequency){
    osc.getByteFrequencyData(data.current)
    ctx.fillStyle='#92decf'
    for(let i=0;i<w-1;i+=3){
     const u=Math.round(2**(10*i/w)),height=data.current[u]/255*(h-1)
     ctx.fillRect(i,h-height,2,height)
    }
   }else{
    const values=S.audio.buffer
    osc.getFloatTimeDomainData(values)
    let i=0
    for(;i<850;i++)if(values[i]<0&&values[i+1]>=0)break
    ctx.strokeStyle='#75e6c5';ctx.lineWidth=1.35;ctx.beginPath()
    for(let k=0;k<w;k++)ctx.lineTo(k,h*.5-clamp(values[i+Math.floor(960*k/w)]*2.3,-1,1)*(h*.48))
    ctx.stroke()
   }
 },33)
 return <button class="master-scope" onClick={()=>setFrequency(!frequency)} title="主输出 · 切换波形与频谱"><canvas ref={canvas}/><span class="num" ref={tag}>SPACE 试听</span></button>
}
export function Header(){
 const {p}=S,active=S.audio.active
 return <header class="topbar">
  <Logo/>
  <span class="separator history-start"/>
  <div class="preset-bar">
   <IconButton name="上一个预设" click={()=>S.setPreset(S.factory-1)}><ChevronLeft/></IconButton>
   <button class="preset-btn" onClick={()=>S.open('library')} title="音色库"><span>{p.name}{S.dirty?<i> •</i>:''}</span><ChevronDown/></button>
   <IconButton name="下一个预设" click={()=>S.setPreset(S.factory+1)}><ChevronRight/></IconButton>
  </div>
  <div class="row files">
   <IconButton name="载入音色 (.partia)" click={()=>S.patchInput?.click()}><FolderOpen/></IconButton>
   <IconButton name="保存音色 (Ctrl S)" click={()=>S.open('rename')}><Save/></IconButton>
  </div>
  <span class="separator"/>
  <div class="row history-tools">
   <IconButton disabled={!S.history.length} name="撤销 (Ctrl Z)" click={()=>S.recover(true)}><Undo2/></IconButton>
   <IconButton disabled={!S.redoStack.length} name="重做 (Ctrl Y)" click={()=>S.recover(false)}><Redo2/></IconButton>
  </div>
  <Scope/>
  <div class="top-right row">
   <IconButton name="操作指南与快捷键" click={()=>S.open('help')}><CircleHelp/></IconButton>
   <button class="action export" onClick={()=>S.open('export')}><Download/>{S.exportProgress<0?'导出 WAV':pct(S.exportProgress)}</button>
   <button class={'action power'+(active?' live':' primary')} onClick={()=>{S.stop();S.audio.toggle().catch(S.error)}} title={PARTIA_PLUGIN?'切换宿主音频输出':'琴键也会自动启用音频'}><Power/>{PARTIA_PLUGIN?(active?'宿主输出':'已静音'):(active?'音频已开':'启用音频')}</button>
  </div>
 </header>
}
function Budget(){
 const ref=useRef<HTMLSpanElement>(null),bar=useRef<HTMLDivElement>(null),count=useRef<HTMLSpanElement>(null)
 const actual=useRef<HTMLSpanElement>(null)
 const p=S.plan
 useFrame(()=>{
  const voices=S.audio.active?S.meter.notes:0
  const v=p.estimate*Math.max(1,voices)/p.budget
  const limit=p.voices||'∞'
  const load=S.audio.load
  if(actual.current){
   actual.current.textContent=S.audio.active?pct(load):'—'
   actual.current.style.color=load>.81?'var(--danger)':load>.6?'var(--amber)':'var(--teal)'
  }
  if(ref.current)ref.current.textContent=pct(v)
  if(ref.current)ref.current.style.color=v>.81?'var(--danger)':v>.6?'var(--amber)':''
  if(count.current)count.current.textContent=voices+' / '+limit
  if(bar.current){bar.current.style.width=clamp(v)*100+'%';bar.current.style.background=v>.81?'var(--danger)':v>.6?'var(--amber)':'var(--teal)'}
 },115)
 return <button class="budget row" title="DSP 为渲染用时占比，预算按图估算。点击设置复音与缓冲。" onClick={()=>S.open('engine')}>
  <span class="num sr">{round(S.sr/1000,1)} kHz</span><span class="budget-sep"/>
  <span class="row"><AudioLines size={15}/><span ref={count} class="num">0 / {p.voices||'∞'}</span></span>
  <span class="budget-sep"/><span class="row"><Cpu size={15}/>DSP <span class="num" ref={actual}>—</span></span>
  <span class="row budget-estimate"><span class="budget-label">预算</span> <span class="budget-track"><div ref={bar}/></span><span class="num" ref={ref}>{pct(p.estimate/p.budget)}</span></span>
  <Settings2 size={15}/>
 </button>
}
export function Nav(){
 const items:[View,string,any][]=[['blueprint','蓝图',Workflow],['grid','组内节点',Boxes],['edit','音色设计',SlidersHorizontal],['stack','模块链',Layers],['routes','调制路由',Network]]
 return <nav class="row between tabs">
  <div class="row sections">{items.filter(([key])=>key!=='stack'||!S.g.grid).map(([key,text,Icon])=><button class={(S.view==='stack'&&S.g.grid?'grid':S.view)===key?'current':''} aria-pressed={(S.view==='stack'&&S.g.grid?'grid':S.view)===key} onClick={()=>{S.view=key;S.notify()}}>
   <Icon size={16}/>{text}{key==='routes'&&S.p.routes.length>0&&<small>{S.p.routes.length}</small>}</button>)}</div><Budget/>
 </nav>
}
function GroupRow({g}:{g:Group}){
 const {p}=S,on=g.id===S.g.id,vu=useRef<HTMLSpanElement>(null)
 const n=S.plan.layers.find(l=>l.g.id===g.id)?.ids.length??0
 const color=colors[g.color]
 useFrame(()=>{if(vu.current){const level=(S.meter.levels[g.id]||0);vu.current.style.width=!S.audio.active||level===0?'0':clamp((gainToDb(level)+46)/46)*100+'%'}},45)
 const label=g.filter==='custom'?'选中 '+n+' 根':(g.lo===1&&g.hi>=p.limit?'全频':'H'+g.lo+'–'+Math.min(p.limit,g.hi))+(g.filter==='even'?' 偶':g.filter==='odd'?' 奇':'')
 const toggle=(k:'mute'|'solo')=>S.mutate(p=>{const a=p.groups.find(x=>x.id===g.id)!;a[k]=!a[k]})
 return <div class={'group-entry'+(on?' chosen':'')+(!g.active||g.mute?' inactive':'')} style={{'--g':color}}>
  <button class="gselect" onClick={()=>S.chooseGroup(g.id)} title={g.name+' · '+n+' 根'}>
   <span class="name-row"><i class="dot" style={{background:color}}/>{g.name}</span>
   <span class="group-description num">{g.output?label:'仅发送'}</span>
  </button>
  <div class="row gap3 ms">
   <button class={g.mute?'muted':''} title="静音直达输出" aria-label={g.name+'静音'} aria-pressed={g.mute} onClick={()=>toggle('mute')}>M</button>
   <button class={g.solo?'solo':''} title="独奏" aria-label={g.name+'独奏'} aria-pressed={g.solo} onClick={()=>toggle('solo')}>S</button>
  </div>
  <span class="grp-vu"><span ref={vu}/></span>
 </div>
}
export function Sidebar(){
 const {g,p}=S
 return <aside class="sidebar panel">
  <div class="side-top">
   <div class="panel-top"><div class="title"><Layers size={16}/>分音组 <small class="count">{p.groups.length}</small></div>
    <IconButton name="添加分音组" cls="addgroup" disabled={p.groups.length>=MAX_GROUPS} click={()=>S.open('choose')}><Plus/></IconButton>
   </div>
   <div class="group-list">{p.groups.map(x=><GroupRow key={x.id} g={x}/>)}</div>
   <div class="group-tools">
    <button title="复制当前组，独立发声" onClick={()=>S.newGroup('copy')}><Copy size={14}/>叠加</button>
    <button title="将分音转移到独立组" onClick={()=>S.open('split')}><Scissors size={14}/>拆出</button>
    <IconButton disabled={p.groups.length===1} name="删除分音组" click={()=>S.open('alerts')}><Trash2/></IconButton>
   </div>
  </div>
  <div class="group-info">
   <div class="panel-top">
    <button class="group-name" onClick={()=>S.open('scope')} title="编辑名称、颜色与分音选择"><span class="dot" style={{background:'var(--group)'}}/>{g.name}<PenLine size={13}/></button>
    <Switch name="启用当前组（包括发送）" active={g.active} toggle={()=>S.edit(g=>{g.active=!g.active})}/>
   </div>
   <button class="range-btn" onClick={()=>S.open('scope')}><span>分音范围</span><span class="num">{g.filter==='custom'?'自选 '+g.ids.length:'H'+g.lo+'–'+Math.min(g.hi,p.limit)}</span><ChevronRight size={14}/></button>
   <div class="tune row between">
    <label>移调 <NumberField label="组移调" value={g.tune} min={-48} max={48} step={1} format={v=>signed(v)+' st'} set={x=>S.edit(g=>{g.tune=x},'tune')}/></label>
    <label>微调 <NumberField label="组微调" value={g.cents} min={-100} max={100} step={1} format={v=>signed(v)+' ct'} set={x=>S.edit(g=>{g.cents=x},'cents')}/></label>
   </div>
   <div class="row group-pots">
    <Knob accent="var(--group)" label="音量" value={g.gain} min={-60} max={12} step={.1} init={0} format={v=>signed(v,1)+' dB'} set={x=>S.edit(g=>{g.gain=x},'gain')}/>
    <Knob accent="var(--group)" label="声像" value={g.pan} min={-1} max={1} step={.01} init={0} format={formatPan} set={x=>S.edit(g=>{g.pan=x},'pan')}/>
   </div>
   {g.source?<button class="range-btn" onClick={()=>{S.view='stack';S.notify()}}><Cable size={15}/> 分音接收 <span>{p.groups.find(x=>x.id===g.source)?.name}</span></button>:
   <div class="follow-row"><div class="row between">
    <button class={'follow'+(g.follow?' lit':'')} title="关闭跟随后本组独立设置 Morph" onClick={()=>S.edit(g=>{g.follow=!g.follow;if(!g.follow)g.morph=p.morph})}>{g.follow?<Link2/>:<Pin/>}{g.follow?'跟随主变形':'本组固定'}</button>
    <span class="num">{pct(g.follow?p.morph:g.morph)}</span>
   </div>
   <Slider mini label="组 Morph" min={0} max={1} step={.001} value={g.follow?p.morph:g.morph} set={x=>S.edit(g=>{g.follow=false;g.morph=x},'layerMorph')} accent="var(--group)"/></div>}
  </div>
 </aside>
}
const keys='awsedftgyhujkolp;'
const black=[1,3,6,8,10]
const isTyping=(el:EventTarget|null)=>el instanceof HTMLInputElement&&el.type!=='range'||el instanceof HTMLTextAreaElement||el instanceof HTMLSelectElement||el instanceof HTMLElement&&el.isContentEditable
export function useMusicKeys(){
 useEffect(()=>{
  const keydown=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&S.dialog==='engine'){S.stop();return}
   if(S.dialog||isTyping(e.target)||e.altKey)return
   const key=e.key.toLowerCase()
   if(e.ctrlKey||e.metaKey){
    if(key==='z'||key==='y'){e.preventDefault();S.recover(key==='z'&&!e.shiftKey)}
    if(key==='s'){e.preventDefault();S.open('rename')}
    if(key==='o'){e.preventDefault();S.patchInput?.click()}
    return
   }
   if(e.repeat)return
   if(key==='escape'){S.stop();return}
   if(key==='z'||key==='x'){S.octave=clamp(S.octave+(key==='x'?1:-1),0,6);S.notify();return}
   if(key===' '){e.preventDefault();S.toggleHold();return}
   const i=keys.indexOf(key)
   if(i>=0&&key.length===1){e.preventDefault();S.press('k:'+e.code,12*(S.octave+1)+i)}
  }
  const keyup=(e:KeyboardEvent)=>{S.up('k:'+e.code)}
  const blur=()=>S.releaseKeys()
  document.addEventListener('keydown',keydown);document.addEventListener('keyup',keyup)
  window.addEventListener('blur',blur)
  return ()=>{document.removeEventListener('keydown',keydown);document.removeEventListener('keyup',keyup);window.removeEventListener('blur',blur)}
 },[])
}
function Piano(){
 const base=(S.octave+1)*12
 const down=useRef(new Map<number,number>())
 const press=(e:PointerEvent,note:number)=>{
  const k='p:'+e.pointerId
  if(down.current.get(e.pointerId)===note)return
  if(down.current.has(e.pointerId))S.up(k)
  down.current.set(e.pointerId,note);S.press(k,note,clamp(.72+(e.pressure||.5)*.28))
 }
 const release=(e:PointerEvent)=>{S.up('p:'+e.pointerId);down.current.delete(e.pointerId)}
 const held=new Set(S.playing.values())
 let pos=0
 const list=Array.from({length:37},(_,i)=>{
  const b=black.includes(i%12),n=base+i
  const l=pos-(b?.32:0)
  if(!b)pos++
  return {n,b,l,i}
 })
 return <div class="piano" data-qa="keys" onPointerMove={e=>{
  if(!down.current.has(e.pointerId))return
  const key=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-midi]')
  if(key)press(e,Number(key.dataset.midi))
 }}>
  {list.map(({n,b,l,i})=><button key={n} class={'key '+(b?'black':'white')+(held.has(n)?' held':'')} aria-label={noteName(n)} title={noteName(n)+' · '+round(hz(n),1)+' Hz'} data-midi={n} style={{left:l/pos*100+'%',width:(b?.64:1)/pos*100+'%'}}
   onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);press(e,n)}}
   onPointerUp={release} onLostPointerCapture={release} onPointerCancel={release}
   onClick={e=>{if(!e.detail&&!(e as any).pointerType){const id='a:'+n;S.press(id,n);window.setTimeout(()=>S.up(id),350)}}}>
   {n%12===0&&<b>{noteName(n)}</b>}{i<keys.length&&<span>{keys[i].toUpperCase()}</span>}
  </button>)}
 </div>
}
function Meter(){
 const ref=useRef<HTMLCanvasElement>(null)
 let last=useRef([0,0])
 useFrame(()=>{
  const c=ref.current;if(!c)return
  const {ctx,w,h}=setup(c)
  const levels=S.audio.active?[S.meter.peakL,S.meter.peakR]:[0,0]
  for(let j=0;j<2;j++){
   const n=24,step=h/n,l=last.current[j]=Math.max(last.current[j]*.915,clamp((gainToDb(levels[j])+48)/48))
   for(let k=0;k<n;k++){
    ctx.fillStyle=k/n<l?(k>=23?'#ff7b74':k>=19?'#ffbc73':'#65ddbf'):'#333b43'
    ctx.fillRect(j*(w*.5+1),h-(k+1)*step+1,w*.5-1,Math.max(1,step-.9))
   }
  }
 },34)
 return <canvas ref={ref} class="meter" title="左右声道峰值"/>
}
export function Keyboard(){
 const {p}=S
 return <footer class="keyboard panel">
  <div class="perform">
   <div class="row octave"><IconButton name="降低八度 Z" disabled={S.octave<=0} click={()=>{S.octave--;S.notify()}}><ChevronLeft/></IconButton>
    <span class="num">C{S.octave}</span><IconButton name="升高八度 X" disabled={S.octave>=6} click={()=>{S.octave++;S.notify()}}><ChevronRight/></IconButton></div>
   <button class={'action hold '+(S.held!==undefined?'lit':'')} title="空格键持续演奏最近的音符" onClick={()=>S.toggleHold()}>{S.held!==undefined?<Square/>:<Play/>}保持 {noteName(S.held!==undefined?S.playing.get(S.held)??S.lastMidi:S.lastMidi)}</button>
  </div>
  <Piano/>
  <div class="master">
   <div class="dock-btns">
    {PARTIA_PLUGIN?<span class="mini on" title="由宿主发送 MIDI">MIDI</span>:<button class={'mini'+(S.midiIn?' on':'')} onClick={()=>S.open('midi')} title="连接 MIDI">MIDI</button>}
    <button class="mini panic" onClick={()=>S.stop()} title="立即静音 · Esc">全停</button>
   </div>
   <Knob label="主音量" min={-60} max={6} step={.1} value={p.level} init={-10} format={v=>signed(v,1)+' dB'} set={v=>S.mutate(p=>{p.level=v},'output')}/>
   <Meter/>
  </div>
 </footer>
}
