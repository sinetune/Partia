import {useState,useLayoutEffect,useRef} from 'preact/hooks'
import {Copy,Plus,Minus,Maximize,LayoutGrid,AudioLines,Volume2,ChevronDown,ChevronUp,GripVertical,PanelRight,MousePointer2,Link2,Layers} from 'lucide-preact'
import {kindNames} from './workbench'
import {S} from './studio'
import {colors,clamp,gainToDb,OPS,type Group,type RouteKind} from '../dsp/model'
import {Slider,NumberField,IconButton,Switch,useFrame,pct,round} from './controls'
import {duplicate,grow,blocks,cables,pinY,trace,positions,anchor,path,compatible,keyOf,pinId,palette,sockets,labels,wire,cut,type Pin,type Block,type Cable,type Point} from './patchbay'
import {Inspector,Master,Morph,goto,Tools,dropTool,startTool} from './inspector'

function Meter({group,channel}:{group?:Group;channel?:'L'|'R'}){
 const bar=useRef<HTMLSpanElement>(null)
 useFrame(()=>{
  const peak=group?S.meter.levels[group.id]:channel==='R'?S.meter.peakR:S.meter.peakL
  if(bar.current)bar.current.style.transform='scaleX('+(peak&&S.audio.active?clamp((gainToDb(peak)+54)/54):0)+')'
 },40)
 return <div class="bp-meter"><span ref={bar}/></div>
}
function Material(){
 const p=S.p,pcm=S.clip?.pcm
 const bars=Array.from({length:38},(_,i)=>{
  const a=p.partials[i]?.amp??0
  let peak=0
  if(pcm)for(let j=0;j<64;j++)peak=Math.max(peak,Math.abs(pcm[Math.floor((i+j/64)*pcm.length/38)]))
  return {a,b:peak}
 })
 const max=Math.max(.001,...bars.map(v=>v.b))
 return <>
  <button class="bp-material" title="编辑 A / B" onClick={()=>goto('edit')}>
   <svg viewBox="0 0 174 64">
    {bars.map(({a,b},i)=><g><path stroke="var(--teal)" stroke-width="2.5" d={`M${i*4+20} 28v-${clamp(Math.sqrt(a))*26}`}/>
     <path stroke="var(--amber)" stroke-width="2.5" d={`M${i*4+20} ${48-b/max*14}v${b/max*28}`}/></g>)}
    <text fill="var(--teal)" y="21">A</text><text fill="var(--amber)" y="53">B</text>
   </svg>
  </button><Morph/>
 </>
}
function Bus(){
 return <>
  <div class="bp-stereo">{(['L','R'] as const).map(c=><div class="row">{c}<Meter channel={c}/></div>)}
   <div class="row between"><span>−54</span><span>−36</span><span>−18</span><span>0 dB</span></div>
  </div><Master/>
 </>
}
function Rack({g,edit,add}:{g:Group;edit:(f:(g:Group)=>void)=>void;add:(e:MouseEvent)=>void}){
 const n=S.plan.layers.find(l=>l.g.id===g.id)?.ids.length??0
 return <div class="bp-rack">
  <div class="row between"><span class="num">{n} 根</span><span class="num">{round(g.gain,1)} dB</span></div>
  <Meter group={g}/>
  {g.grid?<button class="mini grid-enter" onClick={()=>goto('grid')}>{g.grid.nodes.length} 个节点 ↗</button>:<div class="bp-slots">
   {g.ops.slice(0,g.ops.length>2?1:2).map((o,i)=><button key={o.id} class={o.on?'':'off'} title={OPS[o.kind].name+' · 拖动排序，点击旁通'} draggable onDragStart={e=>startTool(e,{kind:o.kind,group:g.id,id:o.id})} onDrop={e=>dropTool(e,g,i)} onClick={()=>edit(x=>{x.ops[i].on=!o.on})}>{OPS[o.kind].name}</button>)}
   {g.ops.length>2&&<button onClick={()=>goto('stack')}>另 {g.ops.length-1} 个</button>}
   <button class="bp-add" title={'向'+g.name+'添加模块'} onClick={add}><Plus size={13}/>{!g.ops.length&&'模块'}</button>
  </div>}
 </div>
}

type Camera=Point&{z:number}
type Drag={at:Point;cam:Camera;node?:Block;pin?:Pin;moved:boolean}
const client=(e:MouseEvent)=>({x:e.clientX,y:e.clientY})
const delta=(p:Point,q:Point,z=1)=>({x:(p.x-q.x)/z,y:(p.y-q.y)/z})
function fit(nodes:Block[],w:number,h:number){
 const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y))
 const width=Math.max(...nodes.map(n=>n.x+n.w))-x,height=Math.max(...nodes.map(n=>n.y+n.h))-y
 const z=clamp(Math.min((w-36)/(width+112),(h-40)/(height+26)),.08,1.25)
 return {z,x:w/2-(x+width/2)*z,y:h/2-(y+height/2)*z}
}
export function Blueprint(){
 const {p,g}=S
 const [open,setOpen]=useState<string[]>([])
 const [special,setSpecial]=useState(''),[edge,setEdge]=useState('')
 const [cam,setCam]=useState<Camera>({x:0,y:0,z:1})
 const [multi,setMulti]=useState<string[]>([])
 const [live,setLive]=useState<Block[]|null>(null)
 const [plug,setPlug]=useState<Pin|null>(null),[tip,setTip]=useState<Point|null>(null)
 const [spawn,setSpawn]=useState<{pin:Pin;at:Point}|null>(null)
 const [menu,setMenu]=useState<Point|null>(null),[hide,setHide]=useState(false)
 const drag=useRef<Drag|null>(null),stage=useRef<HTMLDivElement>(null)
 const nodes=blocks(p,false,open).map(n=>live?.find(x=>x.key===n.key)??n),lines=cables(p,open)
 const line=lines.find(l=>l.id===edge)
 const selected=special||keyOf(g)
 const byKey=(k:string)=>nodes.find(n=>n.key===k)!
 const local=(e:MouseEvent)=>delta(client(e),stage.current!.getBoundingClientRect())
 const world=(e:MouseEvent)=>delta(local(e),cam,cam.z)
 const center=(all=blocks(S.p,false,open))=>{
  const el=stage.current!
  setCam(fit(all,el.clientWidth,el.clientHeight))
 }
 const zoom=(factor:number,at?:Point)=>{
  const el=stage.current!,pt=at??{x:el.clientWidth/2,y:el.clientHeight/2}
  setCam(c=>{
   const z=clamp(c.z*factor,.08,2.4)
   return {z,x:pt.x-(pt.x-c.x)*z/c.z,y:pt.y-(pt.y-c.y)*z/c.z}
  })
 }
 const clear=()=>{setSpawn(null);setPlug(null);setTip(null);setMenu(null);setLive(null);drag.current=null}
 const back=()=>{setEdge('');setSpecial('')}
 const select=(n:Block)=>{
  setEdge('');setSpecial(n.group?'':n.key)
  if(n.group&&S.selected!==n.group.id)S.chooseGroup(n.group.id)
 }
 const copySelection=()=>{
  let ids:string[]=[]
  S.mutate(p=>{ids=duplicate(p,multi.length?multi:[g.id])})
  if(ids.length){setMulti(ids);S.chooseGroup(ids[0])}
 }
 const inspect=(c:Cable)=>{
  setMulti([])
  select(byKey(c.b.key==='out'?c.a.key:c.b.key));setEdge(c.id);setHide(false)
  if(c.id.startsWith('r:'))S.lastRoute=c.id.slice(2)
 }
 const cableLabel=(c:Cable)=>{
  const name=(key:string)=>byKey(key).group?.name??(key==='in'?'A/B':'主输出')
  const type=c.kind==='direct'?'直达':c.kind==='partial'?'分音':kindNames[c.kind]
  return name(c.a.key)+' → '+name(c.b.key)+' · '+type
 }
 const disconnect=(c:Cable)=>{S.mutate(p=>cut(p,c));back();clear()}
 const link=(a:Pin,b:Pin)=>{
  let id=''
  S.mutate(p=>{id=wire(p,a,b)})
  const c=cables(S.p).find(x=>x.id===id)
  if(c)inspect(c)
  clear()
 }
 useLayoutEffect(()=>{
  const el=stage.current!
  const obs=new ResizeObserver(()=>center(blocks(S.p,false,open)))
  obs.observe(el)
  const wheel=(e:WheelEvent)=>{if((e.target as Element).closest('.bp-menu'))return;e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-150,150)*.0016),local(e))}
  el.addEventListener('wheel',wheel,{passive:false})
  return ()=>{obs.disconnect();el.removeEventListener('wheel',wheel)}
 },[open])
 const keys=p.groups.map(x=>x.id).join('/')
 useLayoutEffect(()=>{clear();back();setMulti(prev=>prev.filter(id=>p.groups.some(x=>x.id===id)));center()},[keys])
 useLayoutEffect(()=>{
  if(!S.focusCable)return
  const cable=lines.find(c=>c.id===S.focusCable)
  S.focusCable=''
  if(cable){clear();inspect(cable)}
 },[S.focusCable])
 const geometry=nodes.map(n=>[n.key,n.h]).sort().join('/')
 useLayoutEffect(()=>{if(!drag.current)center()},[geometry])
 const topology=p.groups.map(g=>g.source).join('/')+p.routes.map(r=>[r.from,r.to,r.on]).join('/')
 useLayoutEffect(()=>{if(!p.layout)center()},[topology])
 useLayoutEffect(()=>{
  const press=(e:KeyboardEvent)=>{
   if(S.dialog||(e.target as Element)?.closest('input:not([type=range]),textarea,[contenteditable=true]'))return
   if(e.key==='Escape'){clear();setMulti([])}
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'&&!special&&!line){e.preventDefault();if(!e.repeat)copySelection()}
   if(e.key==='Delete'||e.key==='Backspace'){
    e.preventDefault()
    if(e.repeat||plug||menu)return
    if(line)disconnect(line)
    else if(special)S.message('共享声源和主输出是固定端口，不能删除')
    else{
     const ids=multi.length?multi:[g.id]
     S.removeGroup(ids);setMulti([])
    }
   }
   if(e.key==='Home')center()
  }
  document.addEventListener('keydown',press)
  return ()=>document.removeEventListener('keydown',press)
 })
 function begin(e:PointerEvent,n?:Block,pin?:Pin){
  if(e.button!==0&&e.button!==1)return
  e.stopPropagation()
  setMenu(null)
  if(pin&&plug){
   if(pinId(pin)===pinId(plug))clear()
   else link(plug,pin)
   return
  }
  if(!pin)clear()
  if(n?.group&&e.shiftKey){
   const id=n.group.id,current=multi.length?multi:special?[]:[g.id]
   const next=current.includes(id)?current.filter(k=>k!==id):[...current,id]
   setMulti(next)
   if(next.length)select(byKey('g:'+next[next.length-1]))
   return
  }
  if(!n?.group||!multi.includes(n.group.id))setMulti([])
  if(n)select(n)
  if(pin){setPlug(pin);setTip(world(e))}
  drag.current={at:client(e),cam,node:n,pin,moved:false}
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
 }
 function move(e:PointerEvent){
  if(plug&&!spawn)setTip(world(e))
  const d=drag.current
  if(!d)return
  const {x,y}=delta(client(e),d.at)
  if(!d.moved&&Math.hypot(x,y)<3)return
  d.moved=true
  if(d.pin)return
  if(d.node){
   const step=e.altKey?1:12
   const dx=Math.round(x/d.cam.z/step)*step,dy=Math.round(y/d.cam.z/step)*step
   const initial=blocks(p,false,open)
   setLive(initial.filter(n=>n.key===d.node!.key||n.group&&multi.includes(n.group.id)).map(n=>({
    ...n,x:clamp(n.x+dx,-99000,99000),y:clamp(n.y+dy,-99000,99000)
   })))
  }else setCam({...d.cam,x:d.cam.x+x,y:d.cam.y+y})
 }
 const pins:Pin[]=[]
 for(const n of nodes){
  if(n.group&&open.includes(n.group.id))for(const o of n.group.ops)pins.push({key:n.key,type:'control',side:'in',op:o.id})
  for(const type of n.group?sockets:[n.key==='in'?'partial' as const:'audio' as const]){
   if(n.key!=='in')pins.push({key:n.key,type,side:'in'})
   if(n.key!=='out')pins.push({key:n.key,type,side:'out'})
  }
 }
 function end(e:PointerEvent){
  const d=drag.current;drag.current=null
  if(!d)return
  if(d.pin&&d.moved){
   const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-pin]')?.dataset.pin
   const dest=pins.find(pin=>pinId(pin)===target)
   if(dest)link(d.pin,dest)
   else if(!document.elementFromPoint(e.clientX,e.clientY)?.closest('.bp-node')){
    const pos=local(e),el=stage.current!
    setSpawn({pin:d.pin,at:world(e)})
    setMenu({x:clamp(pos.x,4,el.clientWidth-260),y:clamp(pos.y,4,el.clientHeight-180)})
   }else clear()
  }else if(d.node&&live){
   S.place(positions(nodes));setLive(null)
  }else if(!d.node&&!d.pin&&!d.moved)setEdge('')
 }
 function openMenu(e:MouseEvent){
  const r=stage.current!.getBoundingClientRect()
  clear();setHide(false)
  setMenu({x:clamp(e.clientX-r.x,4,r.width-260),y:clamp(e.clientY-r.y,4,r.height-316)})
 }
 function renderPin(pin:Pin,n:Block){
  const id=pinId(pin),t=pin.type,connected=lines.some(c=>pinId(c.a)===id||pinId(c.b)===id)
  const op=n.group?.ops.find(o=>o.id===pin.op)
  const name=(n.group?.name??(n.key==='in'?'共享声源':'主输出'))+(op?OPS[op.kind].name:'')+labels[t]+(pin.side==='in'?'输入':'输出')
  return <button key={id} data-pin={id} title={name} aria-label={name}
   class={'bp-pin '+pin.side+(connected?' linked':'')+(plug?(compatible(plug,pin)?' valid':pinId(plug)===id?' pending':' dim'):'')}
   style={{top:pinY(n,pin),'--pin':palette[t]}} onPointerDown={e=>begin(e,undefined,pin)}
   onClick={e=>{if(e.detail===0){if(plug)link(plug,pin);else setPlug(pin)}}}>
   <i/>{n.group&&!pin.op&&<span>{labels[t]}</span>}
  </button>
 }
 function renderNode(n:Block){
  const x=n.group,color=x?colors[x.color]:n.key==='in'?palette.partial:palette.audio
  const edit=(fn:(g:Group)=>void)=>S.mutate(p=>{fn(p.groups.find(g=>g.id===x!.id)!)})
  return <div key={n.key} data-node={n.key} class={'bp-node'+((selected===n.key||x&&multi.includes(x.id))&&!line?' selected':'')+(x&&!x.active?' off':'')}
   style={{left:n.x,top:n.y,width:n.w,height:n.h,'--tint':color}}
   onPointerDown={e=>{e.stopPropagation();clear();setMulti([]);select(n)}}
   onDragOver={e=>{if(x&&e.dataTransfer?.types.includes('application/x-partia')){e.preventDefault();e.currentTarget.classList.add('receiving')}}}
   onDragLeave={e=>e.currentTarget.classList.remove('receiving')}
   onDrop={e=>{e.currentTarget.classList.remove('receiving');if(x){select(n);dropTool(e,x)}}}>
   <div class="bp-title" onPointerDown={e=>{if(!(e.target as Element).closest('button'))begin(e,n)}}
    onDblClick={e=>{if(!(e.target as Element).closest('button'))x?goto('grid'):n.key==='in'?goto('edit'):S.open('engine')}}>
    {x?<Layers/>:n.key==='in'?<AudioLines/>:<Volume2/>}
    <b>{x?x.name:n.key==='in'?'共享声源':'主输出'}</b>
    {x?<><IconButton name={(open.includes(x.id)?'折叠':'展开')+x.name+'模块'} disabled={!x.ops.length||!!x.grid}
     click={()=>setOpen(open.includes(x.id)?open.filter(id=>id!==x.id):[...open,x.id])}>{open.includes(x.id)?<ChevronUp/>:<ChevronDown/>}</IconButton>
     <button class={x.mute?'muted':''} title="静音直达" onClick={()=>edit(g=>{g.mute=!g.mute})}>M</button>
     <button class={x.solo?'solo':''} title="独奏" onClick={()=>edit(g=>{g.solo=!g.solo})}>S</button>
     <Switch name={'启用'+x.name} active={x.active} toggle={()=>edit(g=>{g.active=!g.active})}/></>:<small>{n.key==='in'?'A / B':'STEREO'}</small>}
   </div>
   {x?<Rack g={x} edit={edit} add={openMenu}/>:n.key==='in'?<Material/>:<Bus/>}
   {x&&open.includes(x.id)&&<div class="bp-expanded">{x.ops.map((o,i)=>{
    const info=OPS[o.kind]
    const props={min:info.min,max:info.max,unit:' '+info.unit,value:o.value,step:info.step,init:info.init,set:(v:number)=>S.mutate(p=>{p.groups.find(g=>g.id===x.id)!.ops[i].value=v},'op'+o.id)}
    return <div key={o.id} class="bp-module" onDrop={e=>dropTool(e,x,i+(e.clientY>e.currentTarget.getBoundingClientRect().top+20*cam.z?1:0))}>
     <div class="row between"><span class="row gap3" draggable onDragStart={e=>startTool(e,{kind:o.kind,group:x.id,id:o.id})}><GripVertical size={14}/>{info.name}</span>
      <NumberField label={x.name+info.name+'参数'} {...props}/>
      <Switch name={'旁通'+info.name} active={o.on} toggle={()=>edit(g=>{g.ops[i].on=!o.on})}/></div>
     <Slider label={x.name+info.name} mini {...props} log={['low','high','comb'].includes(o.kind)}/>
    </div>
   })}</div>}
   {pins.filter(a=>a.key===n.key).map(a=>renderPin(a,n))}
  </div>
 }
 function create(kind?:RouteKind){
  if(!spawn)return
  let id=''
  S.mutate(p=>{id=grow(p,spawn.pin,spawn.at,kind)})
  if(S.p.groups.some(g=>g.id===id))S.chooseGroup(id)
  clear()
 }
 const root=plug&&nodes.find(n=>n.key===plug.key)
 const start=root&&plug&&anchor(root,plug)
 return <main class={'bp'+(hide?' full':'')}>
  <section class="panel bp-board">
   <div class="bp-top row">
    <button class="action compact primary" onClick={()=>S.open('choose')}><Plus/>分音组</button>
    <button class="action compact" onClick={()=>S.open('addRoute')}><Link2/>路由</button>
    {multi.length>1?<button class="action compact" onClick={copySelection}><Copy/>复制 {multi.length} 组</button>:<span class="bp-legend row">{sockets.map(t=><span><i class="dot" style={{background:palette[t]}}/>{labels[t]}</span>)}</span>}
    <div class="row gap3">
     <IconButton name="自动排列" click={()=>{const auto=blocks(p,true,open);S.place(positions(auto));center(auto)}}><LayoutGrid/></IconButton>
     <IconButton name="缩小" click={()=>zoom(.8)}><Minus/></IconButton>
     <button class="num" title="恢复 100%" onClick={()=>zoom(1/cam.z)}>{pct(cam.z)}</button>
     <IconButton name="放大" click={()=>zoom(1.25)}><Plus/></IconButton>
     <IconButton name="适配画布" click={()=>center()}><Maximize/></IconButton>
     <IconButton name="参数面板" active={!hide} click={()=>setHide(!hide)}><PanelRight/></IconButton>
    </div>
   </div>
   <div ref={stage} class="bp-stage" style={{backgroundPosition:cam.x+'px '+cam.y+'px',backgroundSize:24*cam.z+'px '+24*cam.z+'px'}}
    onPointerDown={e=>begin(e)} onPointerMove={move} onPointerUp={end} onPointerCancel={clear}
    onContextMenu={e=>{e.preventDefault();if(!plug)openMenu(e);else clear()}}>
    <div class="bp-world" style={{transform:`translate(${cam.x}px,${cam.y}px) scale(${cam.z})`}}>
     <svg class="bp-wires" width="1" height="1">
      {lines.map(c=>{
       const {d,mid}=trace(c,lines,nodes)
       return <g key={c.id} data-wire={c.id} class={'bp-wire'+(edge===c.id?' selected':'')+(!c.on?' off':'')} style={{color:palette[c.a.type]}}
        onDragOver={e=>{if(c.kind==='partial'&&e.dataTransfer?.types.includes('application/x-partia')){e.preventDefault();e.currentTarget.classList.add('receiving')}}}
        onDragLeave={e=>e.currentTarget.classList.remove('receiving')}
        onDrop={e=>{
         e.currentTarget.classList.remove('receiving')
         if(c.kind!=='partial'||!e.dataTransfer?.types.includes('application/x-partia'))return
         const n=byKey(c.b.key)
         select(n);dropTool(e,n.group!,0)
        }}
        onPointerDown={e=>{e.stopPropagation();clear();if(!e.button)inspect(c)}} onContextMenu={e=>{e.stopPropagation();e.preventDefault();disconnect(c)}}>
        <title>{cableLabel(c)}{c.kind==='partial'?' · 将模块拖到此线插入组首':''}</title>
        <path class="hit" d={d}/><path class="cord" d={d}/>
        {c.id.startsWith('r:')&&<g transform={`translate(${mid.x} ${mid.y})`}><rect x="-23" y="-11" rx="6" width="46" height="22"/><text text-anchor="middle" y="4">{c.kind==='audio'?'发送':c.kind==='control'?'CTRL':c.kind.toUpperCase()}</text></g>}
       </g>
      })}
      {start&&tip&&plug&&<path d={plug.side==='out'?path(start,tip):path(tip,start)} fill="none" stroke={palette[plug.type]} stroke-width="3" pointer-events="none"/>}
     </svg>
     {nodes.map(renderNode)}
    </div>
    {menu&&<div class="panel bp-menu" style={{left:menu.x,top:menu.y}} onPointerDown={e=>e.stopPropagation()}>
     {spawn?<>
      <b style={{color:palette[spawn.pin.type]}}>{labels[spawn.pin.type]} · {spawn.pin.side==='out'?'接到新组':'新建信号源'}</b>
      {spawn.pin.type==='mod'?<div class="bp-tools">{(['pm','fm','am','rm'] as const).map(k=><button onClick={()=>create(k)}><Plus size={14}/>{k.toUpperCase()}</button>)}</div>:
       <button class="action" onClick={()=>create()}><Plus/>新建并接线</button>}
      <button class="mini" onClick={clear}>取消</button>
     </>:<>
     <button class="action" onClick={()=>{clear();S.open('choose')}}><Plus/>新建分音组</button>
     {g.grid?<button class="action" onClick={()=>goto('grid')}>进入组内节点</button>:<><b>添加到「{g.name}」</b><Tools done={clear}/></>}</>}
    </div>}
   </div>
   <div class="bp-status row"><MousePointer2 size={14}/><span>{plug?'连接至高亮的'+labels[plug.type]+'端口 · 右键取消':'拖端口接线 · 点线编辑 · 拖到空白新建组 · Shift 多选'}
    </span><select aria-label="定位连线" value="" onChange={e=>{
     const c=lines.find(c=>c.id===e.currentTarget.value)
     if(c){clear();inspect(c)}
     e.currentTarget.value=''
    }}><option value="" disabled>{p.groups.length} 组 · {lines.length} 条连线</option>
     {lines.map((c,i)=><option value={c.id}>{i+1}　{cableLabel(c)}</option>)}
    </select>
   </div>
  </section>
  {!hide&&<Inspector node={selected} line={line} back={back}/>}
 </main>
}
