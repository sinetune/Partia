import {ArrowDown,ArrowUp,ArrowUpRight,Copy,GitFork,GripVertical,Plus,Trash2,Unplug,X,SlidersHorizontal} from 'lucide-preact'
import {type Group,type OpKind,type Route,colors,depthRange,isAR,OPS,modes,MAX_GROUPS} from '../dsp/model'
import {S,type View} from './studio'
import {IconButton,Slider,Switch,NumberField,Select,pct,formatPan,Knob} from './controls'
import {ControlSettings,kindOptions,ranges,toolTip,groups} from './workbench'
import {type Cable,type Tool,insert,cut,labels,palette} from './patchbay'

export function goto(view:View){S.view=view;S.notify()}
export const startTool=(e:DragEvent,t:Tool)=>{
 const d=e.dataTransfer!
 d.effectAllowed='copyMove'
 d.setData('application/x-partia',JSON.stringify(t))
}
export function dropTool(e:DragEvent,g:Group,index=g.ops.length){
 const raw=e.dataTransfer?.getData('application/x-partia')
 if(!raw)return
 if(g.grid){S.message('请进入组内节点，直接插入所需的分音处理器');return}
 e.preventDefault();e.stopPropagation()
 let t:Tool
 try{t=JSON.parse(raw)}catch{return}
 if(!t||!Object.hasOwn(OPS,t.kind))return
 S.mutate(p=>insert(p,t,g.id,index,e.ctrlKey||e.metaKey))
 S.chooseGroup(g.id)
}
export function Tools({done}:{done?:()=>void}){
 return <div class="bp-tools">{(Object.keys(OPS) as OpKind[]).map(kind=>
  <button key={kind} draggable onDragStart={e=>startTool(e,{kind})} title={toolTip[kind]+' · 拖入组或绿色分音线，也可点击添加'} onClick={()=>{
   S.mutate(p=>insert(p,{kind},S.g.id,S.g.ops.length));done?.()
  }}><Plus size={13}/>{OPS[kind].name}</button>)}</div>
}
export function Morph(){
 return <Slider label="Morph" min={0} max={1} value={S.p.morph} step={.001} format={pct} init={0} set={v=>S.mutate(p=>{p.morph=v},'morph')}/>
}
export function Master(){
 return <Slider label="主音量" min={-60} max={6} step={.1} unit=" dB" value={S.p.level} init={-10} accent="var(--amber)" set={v=>S.mutate(p=>{p.level=v},'level')}/>
}
function RouteControls({r}:{r:Route}){
 const [min,max,step,unit,init]=r.kind==='control'?depthRange[r.target]:ranges[r.kind]
 const props={min,max,step,unit,init,value:r.depth,format:unit?undefined:pct,set:(x:number)=>S.editRoute(r.id,d=>{d.depth=x},'depth')}
 return <>
  <div class="row between"><Select title="连接方式" options={kindOptions} value={r.kind} set={v=>S.editRoute(r.id,d=>{
   d.kind=v;d.depth=v==='control'?depthRange[d.target][4]:ranges[v][4]
  })}/><Switch name="启用连线" active={r.on} toggle={()=>S.editRoute(r.id,d=>{d.on=!d.on})}/></div>
  <div class="row between">深度<NumberField label="连线深度数值" {...props}/></div>
  <Slider label="连线深度" mini {...props}/>
  {isAR(r.kind)&&<>
   <Select title="映射规则" options={Object.entries(modes) as [Route['mode'],string][]} value={r.mode} set={v=>S.editRoute(r.id,d=>{d.mode=v})}/>
   <p class="hint">当前保留 {Object.keys(r.edits).length} 个手工权重</p>
  </>}
  {r.kind==='control'&&<ControlSettings r={r}/>}
  <button class="action" onClick={()=>{S.lastRoute=r.id;goto('routes')}}>{isAR(r.kind)?'编辑分音矩阵':'完整路由设置'}<ArrowUpRight/></button>
 </>
}
function Chain({g}:{g:Group}){
 const move=(a:number,b:number)=>S.edit(d=>{d.ops.splice(b,0,d.ops.splice(a,1)[0])})
 return <div class="bp-chain" onDragOver={e=>e.preventDefault()} onDrop={e=>dropTool(e,g)}>
  <div class="row between"><b>处理链 · {g.ops.length}</b><button class="mini" onClick={()=>goto('stack')}>静态谱 <ArrowUpRight size={13}/></button></div>
  {!g.ops.length&&<div class="bp-empty">直通发声器 · 拖入或点选下方模块</div>}
  {g.ops.map((o,i)=>{
   const d=OPS[o.kind]
   const props={min:d.min,max:d.max,step:d.step,init:d.init,value:o.value,unit:' '+d.unit,set:(v:number)=>S.edit(g=>{g.ops[i].value=v},'op'+o.id)}
   return <div key={o.id} class="bp-op" onDrop={e=>dropTool(e,g,i+(e.clientY>e.currentTarget.getBoundingClientRect().top+e.currentTarget.clientHeight/2?1:0))}>
    <div class="row between"><span class="row gap5" draggable onDragStart={e=>startTool(e,{group:g.id,id:o.id,kind:o.kind})}><GripVertical size={14}/>{d.name}</span>
     <div class="row gap3"><Switch name={'启用'+d.name} active={o.on} toggle={()=>S.edit(g=>{g.ops[i].on=!o.on})}/>
      <IconButton name={'前移'+d.name} disabled={!i} click={()=>move(i,i-1)}><ArrowUp/></IconButton>
      <IconButton name={'后移'+d.name} disabled={i===g.ops.length-1} click={()=>move(i,i+1)}><ArrowDown/></IconButton>
      <IconButton name={'移除'+d.name} click={()=>S.edit((g,p)=>{
       g.ops.splice(i,1);p.routes=p.routes.filter(r=>r.to!==g.id||r.target!=='module'||r.module!==o.id)
      })}><X/></IconButton></div>
    </div>
    <div class="row"><Slider label={d.name} mini {...props} log={['low','high','comb'].includes(o.kind)}/><NumberField label={d.name+'数值'} {...props}/></div>
   </div>
  })}
 </div>
}
function GroupPanel({g}:{g:Group}){
 return <>
  <div class="row between"><div class="row"><i class="dot" style={{background:colors[g.color]}}/>分音组</div>
   <div class="row gap3">
    <IconButton name="复制分音组" disabled={S.p.groups.length>=MAX_GROUPS} click={()=>S.newGroup('copy')}><Copy/></IconButton>
    <IconButton name="分支到新组" disabled={S.p.groups.length>=MAX_GROUPS} click={()=>S.newGroup('branch')}><GitFork/></IconButton>
    <IconButton name="删除分音组" disabled={S.p.groups.length<2} click={()=>S.open('alerts')}><Trash2/></IconButton>
   </div>
  </div>
  <div class="row"><input class="text-input" aria-label="分音组名称" value={g.name} maxLength={32} onChange={e=>{const s=e.currentTarget.value.trim();if(s)S.edit(g=>{g.name=s});else e.currentTarget.value=g.name}}/><button class="action compact" onClick={()=>S.open('scope')}>范围</button></div>
  <div class="row between">
   <Knob label="音量" min={-60} max={12} unit=" dB" value={g.gain} step={.1} init={0} set={v=>S.edit(g=>{g.gain=v},'gain')}/>
   <Knob label="声像" min={-1} max={1} format={formatPan} value={g.pan} step={.01} init={0} set={v=>S.edit(g=>{g.pan=v},'pan')}/>
   <Knob label="移调" min={-48} max={48} unit=" st" value={g.tune} step={1} init={0} set={v=>S.edit(g=>{g.tune=v},'tune')}/>
   <Knob label="微调" min={-100} max={100} unit=" ct" value={g.cents} step={1} init={0} set={v=>S.edit(g=>{g.cents=v},'cents')}/>
  </div>
  <div class="row between">直达主输出<Switch name="直达主输出" active={g.output} toggle={()=>S.edit(d=>{d.output=!d.output})}/></div>
  <button class="action" onClick={()=>goto('edit')}><SlidersHorizontal/>频谱 · 包络 · LFO <ArrowUpRight/></button>
  <button class="action live" onClick={()=>goto('grid')}>进入组内节点 <ArrowUpRight/></button>
  {!g.grid?<><Chain g={g}/><b>模块库</b><Tools/></>:<p class="hint">已自定义 {g.grid.nodes.length} 个节点，{g.grid.links.length} 条连线。</p>}
 </>
}
export function Inspector({line,node,back}:{line?:Cable;node:string;back:()=>void}){
 const {p,g}=S
 const name=(k:string)=>k==='in'?'共享 A/B':k==='out'?'主输出':p.groups.find(x=>x.id===k.slice(2))?.name
 const r=p.routes.find(r=>'r:'+r.id===line?.id)
 return <aside class="panel bp-inspector" key={line?.id??node}>
  {line?<>
   <div class="row between"><b style={{color:palette[line.a.type]}}>{labels[line.a.type]}连接</b><IconButton name="返回分音组" click={back}><X/></IconButton></div>
   <div class="bp-route-name">{name(line.a.key)} → {name(line.b.key)}</div>
   {r?<RouteControls r={r}/>:line.kind==='partial'?<>
    <Select title="分音输入" options={[[ '', '共享 A/B'],...groups().filter(([id])=>id!==g.id)]} value={g.source} set={v=>S.edit(g=>{g.source=v})}/>
    <p class="hint">输入会经过本组筛选。接入上游组后，将继承处理过的分音。</p>
   </>:<p class="hint">关闭直达输出，组间发送仍然有效。</p>}
   {line.a.key!=='in'&&<button class="action danger" onClick={()=>{S.mutate(p=>cut(p,line));back()}}><Unplug/>断开连接</button>}
  </>:node==='in'?<>
   <b>共享声源 A / B</b><Morph/>
   <Slider label="B 时间位置" min={0} max={1} step={.001} value={p.position} format={pct} set={v=>S.mutate(p=>{p.position=v},'pos')}/>
   <div class="row between">冻结<Switch name="冻结" active={p.frozen} toggle={()=>S.freeze()}/></div>
   <button class="action" onClick={()=>goto('edit')}>编辑频谱与轨迹 <ArrowUpRight/></button>
   <button class="action" onClick={()=>S.clipInput?.click()}>导入 B 音频</button>
  </>:node==='out'?<>
   <b>主输出</b><Master/>
   <Slider label="全局宏" min={0} max={1} value={p.macro} format={pct} set={v=>S.mutate(p=>{p.macro=v},'macro')}/>
   {p.groups.map(x=><div class="row between"><span>{x.name}</span><Switch name={x.name+'直达输出'} active={x.output} toggle={()=>S.mutate(p=>{p.groups.find(k=>k.id===x.id)!.output=!x.output})}/></div>)}
   <button class="action" onClick={()=>S.open('engine')}>过采样与复音</button>
  </>:<GroupPanel g={g}/>}
 </aside>
}
