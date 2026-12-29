import {useState,useRef} from 'preact/hooks'
import {ArrowDown,ArrowUp,Plus,X,GripVertical,Copy,Layers,Radio,ArrowUpRight,ChevronRight,Volume2,Blend,SlidersHorizontal,ChevronsRight,Play,Waves,ArrowLeftRight,GitFork,Network,Power,MoveRight,Link2,ChevronUp,SquareDashedMousePointer,ChevronLeft} from 'lucide-preact'
import {S} from './studio'
import {Knob,Slider,Select,IconButton,Switch,NumberField,useFrame,useCanvas,setup,format,ms,pct,round,signed,type Opt} from './controls'
import {type Route,type RouteKind,type ControlSource,type Patch,type MatrixMode,type Group, type OpKind, type Op,type Target,clamp,hz,dbToGain,gainToDb,noteName,partialName,includes,MAX_HARMONICS,TAU,depthRange,destNames,colors,OPS,makeOp,isAR,keyFor,modes,uid} from '../dsp/model'
import {basicWeight,selected} from '../dsp/graph'
import {readSlot} from '../dsp/analysis'
import {mixFreq,mixAmp} from '../dsp/math'
import {grid} from './editor'

export const kindNames:Record<RouteKind,string>={fm:'FM · 线性调频',pm:'PM · 相位调制',am:'AM · 调幅',rm:'RM · 环形调制',audio:'音频发送',control:'控制信号'}
export const kindOptions:Opt<RouteKind>[]=Object.entries(kindNames) as Opt<RouteKind>[]
export const controlNames:Record<ControlSource,string>={lfo:'组内 LFO',env:'振幅包络',velocity:'力度',master:'全局 LFO',macro:'宏控制',key:'键盘跟踪',random:'随机值',follower:'音频包络跟随'}
export const ranges:Record<RouteKind,[number,number,number,string,number]>={
 fm:[-4000,4000,1,' Hz',110],pm:[-12,12,.01,' rad',1],am:[-2,2,.01,'',.7],rm:[0,1,.01,'',.8],audio:[-60,12,.1,' dB',-9],control:[-1,1,.01,'',1]
}
export const groups=():Opt<string>[]=>(S.p.groups.map(g=>[g.id,g.name]))
function partialsAt(g:Group):{id:number;f:number;a:number}[]{
 const src=S.p.groups.find(k=>k.id===g.source)
 if(src)return chain(src).after.filter(x=>includes(g,x.id))
 const {p}=S,amount=g.follow?p.morph:g.morph
 return p.partials.map((a,i)=>{
  const [b,w]=S.bank?readSlot(S.bank,i+1,clamp(p.position+g.posOffset)):[0,0]
  return {id:a.id,f:(a.amp>0?mixFreq(a.ratio,b,amount):b||a.ratio)*hz(p.ref),a:mixAmp(a.amp,w,amount)}
 }).filter(x=>includes(g,x.id))
}
function chain(g:Group){
 let data=partialsAt(g).filter(d=>d.a>1e-7)
 const start=data
 data=data.map(a=>({...a,f:a.f*2**((g.tune+g.cents/100)/12)}))
 const steps=g.ops.map(op=>{
  const v=op.value,before=data
  if(op.on){
   data=data.map(x=>{
    let f=x.f,a=x.a;const base=hz(S.p.ref)
    switch(op.kind){
     case 'ratio':f*=v;break
     case 'low':if(f>v)a=0;break
     case 'high':if(f<v)a=0;break
     case 'shift':f+=v;break
     case 'gain':a*=dbToGain(v);break
     case 'comb':a*=(.04+.96*(.5+.5*Math.cos(TAU*f/v))**2);break
     case 'limit':a=Math.min(a,dbToGain(v));break
     case 'tilt':a*=dbToGain(clamp(v*Math.log2(Math.max(1,f/base)),-80,36));break
     case 'prism':f*=2**(v*.004*Math.log2(Math.max(1,f/base))**1.34);break
    }
    return {id:x.id,f,a}
   }).filter(x=>x.f>0&&x.a>1e-7)
  }
  return {before:before.length,after:data.length}
 })
 return {start,steps,after:data}
}
type Shape=ReturnType<typeof chain>['after']
function FreqStrip({data,accent}:{data:Shape;accent:string}){
 const ref=useCanvas(canvas=>{
  const {ctx:c,w,h}=setup(canvas)
  if(w<=1)return
  grid(c,w,h,8,3)
  c.font='10px Plex,monospace'
  const px=(freq:number)=>6+(w-12)*Math.log2(Math.max(20,freq)/20)/Math.log2(1000)
  const grad=c.createLinearGradient(0,0,0,h)
  grad.addColorStop(0,accent);grad.addColorStop(1,accent+'30')
  for(const p of data){
   if(p.f>=20000)continue
   const x=px(p.f),size=(h-21)*clamp((gainToDb(p.a)+65)/65,0,1)
   c.fillStyle=grad;c.fillRect(x-1.5,h-14-size,3,size);c.fillStyle=accent;c.fillRect(x-1.5,h-15-size,3,1)
  }
  c.fillStyle='#97a6b5';c.textAlign='center'
  for(const f of [40,200,1000,5000,15000])c.fillText(f<1000?String(f):f/1000+'k',px(f),h-3)
 },[data,accent])
 return <div class="well freq-strip"><canvas ref={ref}/></div>
}
const tools=Object.keys(OPS) as OpKind[]
export const toolTip:Record<OpKind,string>={ratio:'频率乘系数',shift:'移动固定 Hz',low:'保留阈值以下',high:'保留阈值以上',prism:'高次分音拉开或压紧',tilt:'相对基频斜率',comb:'按 Hz 周期削弱',limit:'限制每根的振幅',pluck:'高频优先衰减',spread:'交替分配左右声道',gain:'统一改变增益'}
export function Stack(){
 const {g,p}=S
 const calc=chain(g),n=g.ops.length
 const [hover,setHover]=useState(-1),drag=useRef(-1)
 const add=(kind:OpKind)=>S.edit(g=>{if(g.ops.length<24)g.ops.push(makeOp(kind))})
 const move=(a:number,b:number)=>{
  if(a===b||b>=n||a<0||b<0)return
  S.edit(g=>{const v=g.ops.splice(a,1)[0];g.ops.splice(b,0,v)})
 }
 const range=groups().filter(([id])=>id!==g.id)
 const setOp=(id:string,v:number)=>S.edit(g=>{g.ops.find(op=>op.id===id)!.value=v},'op'+id)
 return <main class="stack-page">
  <div class="panel flow">
   <div class="panel-top"><div class="title"><span class="dot" style={{background:'var(--group)'}}/>{g.name} · 处理链</div>
    <button class="action compact" onClick={()=>S.newGroup('branch')} title="将这组处理后的分音发送给一个独立发声组"><GitFork/>发送到新组</button></div>
   <div class="flow-in">
    <div class="row"><span class="wire">分音输入</span><Select title="分音来源" value={g.source} options={[['','共享 A / B'],...range]} set={v=>S.edit(g=>{g.source=v})}/></div>
    <span class="num">{calc.start.length} 根</span>
   </div>
   <div class="steps">
    {!n&&<div class="blank-steps"><SlidersHorizontal/><b>直通发声器</b><span>从模块库添加处理，自动按顺序接线。</span><button class="action" onClick={()=>S.edit(g=>{g.ops.push(makeOp('low',880),makeOp('ratio',2))})}>试试筛选 + 倍频</button></div>}
    {g.ops.map((op,i)=>{
     const d=OPS[op.kind],info=calc.steps[i]
     const opts={label:d.name,value:op.value,min:d.min,max:d.max,unit:' '+d.unit,step:d.step,init:d.init,set:(v:number)=>setOp(op.id,v)}
     return <div class={'step-card'+(hover===i?' targeted':'')+(op.on?'':' bypassed')} key={op.id}
      onDragOver={e=>{if(drag.current>=0){e.preventDefault();setHover(i)}}} onDrop={e=>{if(drag.current>=0){e.preventDefault();move(drag.current,i);setHover(-1);drag.current=-1}}}>
      <div class="row between">
       <div class="row gap5">
        <span class="grip" draggable onDragStart={e=>{drag.current=i;e.dataTransfer!.setData('text/plain','op');e.dataTransfer!.effectAllowed='move'}} onDragEnd={()=>{drag.current=-1;setHover(-1)}}><GripVertical size={15}/></span>
        <Switch active={op.on} name={'启用'+d.name} toggle={()=>S.edit(g=>{g.ops[i].on=!g.ops[i].on})}/>
        <b>{d.name}</b>
        <span class="num count-path">{info.before} → {info.after}</span>
       </div>
       <div class="row gap3">
        <IconButton name={'上移'+d.name} disabled={!i} click={()=>move(i,i-1)}><ArrowUp/></IconButton>
        <IconButton name={'下移'+d.name} disabled={i===n-1} click={()=>move(i,i+1)}><ArrowDown/></IconButton>
        <IconButton name="复制模块" disabled={n>=24} click={()=>S.edit(g=>{g.ops.splice(i+1,0,makeOp(op.kind,op.value))})}><Copy/></IconButton>
        <IconButton name={'删除'+d.name} click={()=>S.edit((g,p)=>{g.ops.splice(i,1);p.routes=p.routes.filter(r=>r.to!==g.id||r.target!=='module'||r.module!==op.id)})}><X/></IconButton>
       </div>
      </div>
      <div class="step-value"><Slider mini {...opts} log={op.kind==='low'||op.kind==='high'||op.kind==='comb'} disabled={!op.on} accent="var(--group)"/><NumberField {...opts}/></div>
     </div>
    })}
   </div>
   <div class="flow-out">
    <div class="row between"><span class="wire amber-ink">加法发声 → 主输出</span><Switch name="直达主输出，关闭仍发送" active={g.output} toggle={()=>S.edit(g=>{g.output=!g.output})}/></div>
    <FreqStrip data={calc.after} accent={colors[g.color]}/>
    <div class="row between micro"><span>参考键静态谱 · {noteName(p.ref)}，调制前</span><span class="num">{calc.after.length} 根</span></div>
   </div>
  </div>
  <div class="panel palette">
   <div class="panel-top"><div class="title"><Layers/>模块库</div><span class="muted-text">按顺序插入</span></div>
   <div class="palette-tools">{tools.map(k=><button class="tool" disabled={n>=24} onClick={()=>add(k)}><span><b>{OPS[k].name}</b><small>{toolTip[k]}</small></span><Plus size={15}/></button>)}</div>
   <div class="group-more">
    <Slider label="B 游标偏移" disabled={!!g.source} min={-1} max={1} value={g.posOffset} step={.005} init={0} format={pct} set={v=>S.edit(g=>{g.posOffset=v},'offs')}/>
    <Slider label="本组残差发送" disabled={!!g.source} min={0} max={1.5} value={g.noise} init={1} format={pct} set={v=>S.edit(g=>{g.noise=v},'noise')}/>
    <button class="action" onClick={()=>S.open('addRoute')}><Network/>新建跨组路由</button>
   </div>
  </div>
 </main>
}
function RouteMatrix({link:r}:{link:Route}){
 const {p}=S
 const src=S.plan.layers.find(l=>l.g.id===r.from)?.ids??[],dst=S.plan.layers.find(l=>l.g.id===r.to)?.ids??[]
 const info=S.plan.routes[r.id],block=12,rows=8
 const [x,setX]=useState(0),[y,setY]=useState(0)
 const [focus,setFocus]=useState<[number,number]>([0,0])
 const [paint,setPaint]=useState(false),[pen,setPen]=useState(.8)
 const brush=useRef(-1)
 const xo=clamp(x,0,Math.max(0,src.length-block)),yo=clamp(y,0,Math.max(0,dst.length-rows))
 const atSrc=src.slice(xo,xo+block),atDst=dst.slice(yo,yo+rows)
 const cx=clamp(focus[0],xo,xo+atSrc.length-1),cy=clamp(focus[1],yo,yo+atDst.length-1)
 const val=(i:number,j:number)=>r.edits[keyFor(dst[i],src[j])]??basicWeight(r,src,dst[i],j,i)
 const edit=(fn:(a:Route)=>void,tag='')=>S.editRoute(r.id,fn,tag)
 const choose=(i:number,j:number,n?:number)=>{
  setFocus([j,i])
  if(n!==undefined){
   const base=basicWeight(r,src,dst[i],j,i)
   edit(d=>{
    const key=keyFor(dst[i],src[j])
    if(Math.abs(base-n)<.0001)delete d.edits[key]
    else d.edits[key]=n
   },'matrix')
  }
 }
 const changeMode=(mode:MatrixMode)=>edit(r=>{r.mode=mode})
 const free=src.some(id=>id>512)||dst.some(id=>id>512)
 if(!src.length||!dst.length)return <div class="hint">输入或目标组还没有分音，请先调整组的分音范围。</div>
 return <div class="matrix-zone">
  <div class="matrix-options">
   <Select title="配对规则" options={Object.entries(modes) as Opt<MatrixMode>[]} value={r.mode} set={changeMode}/>
   {(r.mode==='offset'||r.mode==='pair'||r.mode==='near')&&<Select title="配对依据" options={[['id','按源编号'],['slot','按组内次序']]} value={r.basis} set={basis=>edit(r=>{r.basis=basis})}/>}
   {r.mode==='offset'&&<div class="row micro">偏移<NumberField label="偏移编号" min={-512} max={512} value={r.offset} step={1} set={v=>edit(r=>{r.offset=v},'offset')}/></div>}
   {(r.mode==='offset'||r.mode==='near')&&<button class={'mini'+(r.wrap?' on':'')} onClick={()=>edit(r=>{r.wrap=!r.wrap})}>循环</button>}
   {r.mode==='near'&&<Select title="邻近数量" value={r.width} options={[2,3,4,6,8,12,16].map(v=>[v,v+' 根'])} set={v=>edit(r=>{r.width=v})}/>}
   {r.mode==='broadcast'&&<Select title="广播分音" value={r.single} options={src.map(v=>[v,partialName(v)])} set={v=>edit(r=>{r.single=v})}/>}
   <button class={'mini'+(r.unit?' on':'')} onClick={()=>edit(r=>{r.unit=!r.unit})} title="切换调制取点，关闭直达输出不会关闭调制">{r.unit?'单位振幅':'跟随包络'}</button>
   <button class={'mini'+(paint?' on':'')} onClick={()=>setPaint(!paint)} title="在矩阵上拖动绘制权重">画笔</button>
   {paint&&<NumberField label="画笔强度" min={-1} max={1} value={pen} step={.01} set={setPen} format={pct}/>}
  </div>
  <div class="grid-hdr row between">
   <span>列 · 调制源　行 · 载波</span>
   <div class="row gap5">
    <IconButton name="前一页调制源" disabled={xo===0} click={()=>setX(Math.max(0,xo-block))}><ChevronLeft/></IconButton>
    <span class="num">{xo+1}–{xo+atSrc.length} / {src.length}</span>
    <IconButton name="后一页调制源" disabled={xo+block>=src.length} click={()=>setX(xo+block)}><ChevronRight/></IconButton>
    <span class="budget-sep"/><IconButton name="上一页载波" disabled={yo===0} click={()=>setY(Math.max(0,yo-rows))}><ArrowUp/></IconButton>
    <span class="num">{yo+1}–{yo+atDst.length} / {dst.length}</span>
    <IconButton name="下一页载波" disabled={yo+rows>=dst.length} click={()=>setY(yo+rows)}><ArrowDown/></IconButton>
   </div>
  </div>
  <div class="matrix-scroll">
   <div class="matrix" style={{'--cols':atSrc.length,'--rows':atDst.length}} onContextMenu={e=>e.preventDefault()}
   onPointerMove={e=>{
     if(!paint||!e.buttons)return
     const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-cell]')
     if(!el||!e.currentTarget.contains(el))return
     const k=Number(el.dataset.cell)
     if(k===brush.current)return
     brush.current=k
     choose(Math.floor(k/1000),k%1000,(e.buttons&2)?0:pen)
   }}>
    <span class="axis"></span>
    {atSrc.map((id,j)=><span class={'axis'+(j+xo===cx?' current':'')}>{partialName(id)}</span>)}
    {atDst.map((d,i)=><>
     <span class={'axis'+(i+yo===cy?' current':'')}>{partialName(d)}</span>
     {atSrc.map((s,j)=>{
      const v=val(i+yo,j+xo),label=partialName(s)+' → '+partialName(d),set=r.edits[keyFor(d,s)]!==undefined
      const col=v>0?'#67d7b6':'#ff9865'
      return <button class={'matrix-cell'+(set?' changed':'')+(j+xo===cx&&i+yo===cy?' selected':'')} data-cell={(i+yo)*1000+j+xo}
       aria-label={label} title={label+'　'+signed(v,4)} style={{background:v?'color-mix(in srgb,'+col+' '+(Math.abs(v)*55+16)+'%, #18202a)':''}}
       onPointerDown={e=>{brush.current=(i+yo)*1000+j+xo;choose(i+yo,j+xo,e.button===2?0:paint?pen:undefined)}}
       onClick={e=>{if(e.detail===0)choose(i+yo,j+xo)}}
       onDblClick={()=>choose(i+yo,j+xo,v?0:1)}>{v===0?'·':(v>0?'+':'−')+Math.round(100*Math.abs(v))}</button>
     })}
    </>)}
   </div>
  </div>
  <div class="matrix-bottom">
   <span class="num">{partialName(src[cx])} → {partialName(dst[cy])}</span>
   <Slider mini label="连接权重" min={-1} max={1} value={val(cy,cx)} step={.01} set={v=>choose(cy,cx,v)} accent="var(--teal)"/>
   <NumberField label="矩阵值" min={-1} max={1} value={val(cy,cx)} format={pct} step={.01} set={v=>choose(cy,cx,v)}/>
   <button class="mini" onClick={()=>choose(cy,cx,0)}>断开</button>
   <button class="mini" onClick={()=>edit(d=>{delete d.edits[keyFor(dst[cy],src[cx])]})}>恢复本格</button>
   <button class="mini" disabled={!Object.keys(r.edits).length} onClick={()=>edit(d=>{d.edits={}})}>清除手改</button>
  </div>
  <div class="matrix-status"><span>{info?info.edges+' 条有效连接 · '+info.path+' · '+info.cost+' 次加权 / 采样点':'路由已旁通'}</span>
  <span>{free?'自由分音可按次序或手绘连接':'双击切换 · 右键断开 · 手改项带标记'}</span></div>
 </div>
}
export function ControlSettings({r}:{r:Route}){
 const p=S.p,to=p.groups.find(g=>g.id===r.to)!
 const update=(f:(a:Route)=>void)=>S.editRoute(r.id,f)
 const opts:Opt<Target>[]=(['gain','pitch','pan','morph','position','rate','module','index'] as Target[]).map(k=>[k,destNames[k]])
 const links=p.routes.filter(l=>isAR(l.kind)&&l.to===r.to)
 const source=p.groups.find(x=>x.id===r.from)
 const units=source?.grid?.nodes.map((u,i)=>({u,i})).filter(({u})=>u.kind===r.controls)
 const nodeOptions:Opt<string>[]=(units??[]).map(({u,i})=>[u.id,(i+1)+' · '+controlNames[r.controls]])
 if(!units?.some(({u})=>u.id===r.controls))nodeOptions.unshift(['','默认节点已删除 · 无信号'])
 return <div class="control-settings">
  <div class="row paths">
   <label>来源<select aria-label="控制信号来源" value={r.controls} onChange={e=>update(d=>{d.controls=e.currentTarget.value as ControlSource;delete d.controlUnit})}>{Object.entries(controlNames).map(([k,v])=><option value={k}>{v}</option>)}</select></label>
   <MoveRight/>
   <label>目标<Select title="调制参数" options={opts} value={r.target} set={v=>update(d=>{d.target=v;d.depth=depthRange[v][4];d.module=to.ops[0]?.id??''})}/></label>
  </div>
  {units&&(r.controls==='lfo'||r.controls==='env')&&<Select title="来源节点" value={r.controlUnit??(units.some(({u})=>u.id===r.controls)?r.controls:'')} options={nodeOptions} set={id=>update(d=>{if(id)d.controlUnit=id;else delete d.controlUnit})}/>}
  {r.target==='module'&&(to.ops.length?<Select title="目标模块" value={r.module} options={to.ops.map((o,i)=>[o.id,(i+1)+' · '+OPS[o.kind].name])} set={v=>update(d=>{d.module=v})}/>:<span class="hint">请在目标组添加一个模块</span>)}
  {r.target==='index'&&(links.length?<Select title="调制深度" value={r.path} options={[['','全部音频速率路由'],...links.map(l=>[l.id,kindNames[l.kind]+' · '+p.groups.find(g=>g.id===l.from)!.name] as Opt<string>)]} set={v=>update(d=>{d.path=v})}/>:<span class="hint">目标组还未接入音频速率路由。</span>)}
  {(r.controls==='lfo'||r.controls==='master')&&<Slider label="相邻分音相位差" min={-180} max={180} step={1} value={r.step} unit="°" set={v=>S.editRoute(r.id,d=>{d.step=v},'ctrlStep')}/>}
  <div class="hint">调制量按连接叠加。目标为模块时，深度以模块参数总范围的比例表示。调制深度为正时提高音频速率路由强度，为 −100% 时可将它归零。</div>
 </div>
}
export function Routing(){
 const r=S.link,p=S.p
 const change=(fn:(r:Route)=>void,tag='')=>S.editRoute(r.id,fn,tag)
 const opts=groups(),slice=p.routes
 const partialLinks=p.groups.filter(g=>g.source)
 const [min,max,step,unit,def]=r?(r.kind==='control'?depthRange[r.target]:ranges[r.kind]):ranges.pm
 const name=(id:string)=>p.groups.find(g=>g.id===id)?.name??''
 const remove=()=>S.mutate(p=>{p.routes=p.routes.filter(d=>d.id!==r.id&&d.path!==r.id)})
 return <main class="routes-page">
  <div class="panel route-list">
   <div class="panel-top"><div class="title"><Network/>路由 <small class="count">{p.routes.length+partialLinks.length}</small></div>
    <IconButton name="添加调制连接" cls="addgroup" click={()=>S.open('addRoute')}><Plus/></IconButton>
   </div>
   {partialLinks.map(g=><button class="link-card" onClick={()=>{S.view='stack';S.chooseGroup(g.id)}}><div class="row between"><span class="micro">分音发送</span><ArrowUpRight size={14}/></div><b>{name(g.source)} → {g.name}</b></button>)}
   {slice.map(l=><div key={l.id} class={'link-card'+(l.id===r?.id?' active-link':'')}>
    <button class="link-main" onClick={()=>{S.lastRoute=l.id;S.selected=l.to;S.notify()}}><span class="row micro">{l.kind==='control'?controlNames[l.controls]:kindNames[l.kind]}</span><b>{name(l.from)} → {name(l.to)}</b></button>
    <Switch name="启用路由" active={l.on} toggle={()=>S.editRoute(l.id,a=>{a.on=!a.on})}/>
   </div>)}
   {!r&&<p class="hint">选择两个组，连接它们的分音、音频或调制信号。</p>}
   <button class="action hollow" onClick={()=>S.open('addRoute')}><Plus/>新建路由</button>
   <div class="global-knob">
    <Slider label="全局宏" min={0} max={1} step={.005} value={p.macro} format={pct} init={.5} set={v=>S.mutate(p=>{p.macro=v},'macro')}/>
   </div>
  </div>
  <div class="panel route-page">
   {!r?<div class="empty-routing">
    <div class="patch-glyph"><span>01</span><svg viewBox="0 0 120 72"><path d="M0 36C64 36 55 12 120 12 M0 36C64 36 55 60 120 60" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="60" cy="24" r="4" fill="currentColor"/><circle cx="60" cy="48" r="4" fill="currentColor"/></svg><div><span>02</span><span>03</span></div></div>
    <h2>把一个组变成调制源</h2>
    <p>添加 FM、PM、AM 或环形调制，按编号配对，或逐格绘制分音权重。</p>
    <div class="row">
     <button class="action primary" onClick={()=>S.open('addRoute')}><Plus/>新建连接</button>
     <button class="action" onClick={()=>S.setPreset(4)}>载入 PM 示例</button>
    </div>
   </div>:<>
   <div class="route-head">
    <Select title="来源组" options={opts} value={r.from} set={v=>change(d=>{d.from=v;delete d.controlUnit;d.edits={}})}/>
    <MoveRight size={16}/><Select title="目标组" options={opts} value={r.to} set={v=>change(d=>{d.to=v;d.edits={};d.path='';d.module=p.groups.find(g=>g.id===v)?.ops[0]?.id??''})}/>
    <Select title="调制类型" options={kindOptions} value={r.kind} set={v=>change(d=>{d.kind=v;d.depth=v==='control'?depthRange[d.target][4]:ranges[v][4]})}/>
    <IconButton name="移除路由" click={remove}><X/></IconButton>
   </div>
   <div class="depth-row">
    <span>路由深度</span><Slider mini label="路由深度" min={min} max={max} value={r.depth} init={def} step={step} set={v=>change(d=>{d.depth=v},'depth')}/>
    <NumberField label="路由深度数值" min={min} max={max} step={step} value={r.depth} unit={unit} format={unit?undefined:pct} set={v=>change(d=>{d.depth=v},'depth')}/>
   </div>
   {isAR(r.kind)?<RouteMatrix link={r} key={r.id}/>:r.kind==='control'?<ControlSettings r={r}/>:<div class="control-settings">
    <div class="audio-bus"><Volume2/><span>{name(r.from)}</span><MoveRight/><span>{name(r.to)} · 混音</span></div>
    <Slider label="目标组接收增益" min={-60} max={12} step={.1} init={0} unit=" dB" value={p.groups.find(g=>g.id===r.to)!.receiveDb} set={v=>S.mutate(p=>{p.groups.find(g=>g.id===r.to)!.receiveDb=v},'recv')}/>
    <div class="hint">音频从来源推子后送到目标组音量前。可在模块链关闭来源组的直达输出，发送仍然有效。</div>
   </div>}
   </>}
  </div>
 </main>
}
