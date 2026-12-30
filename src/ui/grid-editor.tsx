import {useRef,useLayoutEffect,useState} from 'preact/hooks'
import {ArrowLeft,ChevronRight,LayoutGrid,Maximize,Minus,Plus,PanelRight,PanelLeft,MousePointer2,X,Trash2} from 'lucide-preact'
import {type Unit,type Kind,type Port,type Cord,output,portInfo,ports,title,nodeName,initialGrid,unitEnv,unitLfo,isOp,addUnit,connectGrid,removeUnit,ensureGrid} from '../dsp/grid'
import {clamp,type Group,type Patch} from '../dsp/model'
import {S} from './studio'
import {IconButton,Select,NumberField,Slider,pct} from './controls'
import {groups} from './workbench'
import {goto} from './inspector'
import {path,palette,type Point} from './patchbay'
import {type Jack,jackId,portY,at,width,height,kindList,curve,tint,label,matches,freeSpot,arrange,possible} from './grid-layout'
import {Library,Details,gridEdit,NodeIcon,Toggle,Preview,primary,cableName} from './grid-controls'

type Camera=Point&{z:number}
type Move={origin:Point;cam:Camera;node?:Unit;jack?:Jack;moved:boolean}
type Popup={pos:Point;at:Point;jack?:Jack;clear?:boolean}
const xy=(e:MouseEvent)=>({x:e.clientX,y:e.clientY})
const sub=(p:Point,q:Point,z=1)=>({x:(p.x-q.x)/z,y:(p.y-q.y)/z})
const mime='application/x-grid-node'
function dragged(e:DragEvent){
 const k=e.dataTransfer?.getData(mime) as Kind
 return kindList.includes(k)?k:undefined
}
function unlinkTargets(p:Patch,g:Group,id?:string){
 p.routes=p.routes.filter(r=>{
  if(r.to===g.id&&r.target==='module'&&(!id||r.module===id))return false
  if(r.from===g.id&&r.kind==='control'&&(r.controls==='env'||r.controls==='lfo')&&(!id||(r.controlUnit??r.controls)===id))return false
  return true
 })
}
export function GridEditor(){
 const g=S.g,grid=g.grid??initialGrid(g)
 const stage=useRef<HTMLDivElement>(null),drag=useRef<Move|null>(null)
 const [focus,setFocus]=useState(grid.nodes.find(n=>n.fx)?.id??grid.nodes.find(n=>n.kind==='osc'||n.kind==='tone')?.id??'out')
 const [cam,setCam]=useState<Camera>({x:0,y:0,z:1})
 const [moving,setMoving]=useState<Point|null>(null)
 const [selection,setSelection]=useState<string[]>([])
 const chosen=selection.filter(id=>grid.nodes.some(n=>n.id===id))
 const [jack,setJack]=useState<Jack|null>(null),[tip,setTip]=useState<Point|null>(null)
 const [popup,setPopup]=useState<Popup|null>(null)
 const [catalog,setCatalog]=useState(true),[details,setDetails]=useState(true)
 const nodes=grid.nodes.map(n=>moving&&(n.id===focus||chosen.includes(n.id))?{
  ...n,x:clamp(n.x+moving.x,-99000,99000),y:clamp(n.y+moving.y,-99000,99000)
 }:n)
 const get=(id:string)=>nodes.find(u=>u.id===id)!
 const selected=get(focus),line=grid.links.find(l=>l.id===focus)
 const jacks=nodes.flatMap(u=>{
  const list:Jack[]=ports(u.kind).map(port=>({id:u.id,port}))
  if(output(u.kind))list.push({id:u.id})
  return list
 })
 const local=(e:MouseEvent)=>sub(xy(e),stage.current!.getBoundingClientRect())
 const world=(e:MouseEvent)=>sub(local(e),cam,cam.z)
 const cancel=()=>{setJack(null);setTip(null);setPopup(null);setMoving(null);drag.current=null}
 function pick(id:string){setSelection([]);setFocus(id);setDetails(true);cancel()}
 const fit=()=>{
  const el=stage.current!
  const all=(S.g.grid??initialGrid(S.g)).nodes
  const x=Math.min(...all.map(n=>n.x)),y=Math.min(...all.map(n=>n.y))
  const w=Math.max(...all.map(n=>n.x+width))-x,h=Math.max(...all.map(n=>n.y+height(n)))-y
  const z=clamp(Math.min((el.clientWidth-42)/w,(el.clientHeight-58)/h),.055,1.32)
  setCam({z,x:el.clientWidth/2-(x+w/2)*z,y:el.clientHeight/2-(y+h/2)*z})
 }
 function zoom(f:number,pt?:Point){
  const el=stage.current!,p=pt??{x:el.clientWidth/2,y:el.clientHeight/2}
  setCam(c=>{
   const z=clamp(c.z*f,.055,2.5)
   return {x:p.x-(p.x-c.x)*z/c.z,y:p.y-(p.y-c.y)*z/c.z,z}
  })
 }
 useLayoutEffect(()=>{
  const el=stage.current!,observer=new ResizeObserver(fit)
  observer.observe(el);fit()
  const wheel=(e:WheelEvent)=>{
   if((e.target as Element).closest('.ge-menu'))return
   e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-150,150)*.0017),local(e))
  }
  el.addEventListener('wheel',wheel,{passive:false})
  return ()=>{el.removeEventListener('wheel',wheel);observer.disconnect()}
 },[])
 function reveal(n:Unit){
  const el=stage.current!,x=cam.x+cam.z*n.x,y=cam.y+cam.z*n.y
  const right=x+width*cam.z,bottom=y+height(n)*cam.z
  if(x<10||right>el.clientWidth-10||y<10||bottom>el.clientHeight-10){
   setCam({...cam,x:cam.x+(x<10?18-x:Math.min(0,el.clientWidth-18-right)),y:cam.y+(y<10?18-y:Math.min(0,el.clientHeight-18-bottom))})
  }
 }
 function add(kind:Kind,pt?:Point,j?:Jack,insert?:Cord){
  const el=stage.current!
  const pos=pt??sub({x:el.clientWidth*.45,y:el.clientHeight*.4},cam,cam.z)
  let id=''
  gridEdit((group,d)=>{
   const n=addUnit(group,kind,0,0)
   if(kind==='osc')n.cycle=true
   const preferred={x:pos.x-(j?(j.port?width:0):width/2),y:pos.y-54}
   Object.assign(n,freeSpot(nodes,preferred,height(n)))
   id=n.id
   if(j){
    if(j.port)connectGrid(d,id,j.id,j.port)
    else{
     const port=ports(kind).find(p=>possible(get(j.id).kind,p))!
     connectGrid(d,j.id,id,port)
    }
   }else if(insert){
    const port=ports(kind).find(p=>possible(get(insert.from).kind,p))
    if(!port||!possible(kind,insert.port as Port))throw Error('此节点无法插入这条连线')
    d.links=d.links.filter(l=>l.id!==insert.id)
    connectGrid(d,insert.from,id,port)
    connectGrid(d,id,insert.to,insert.port as Port).depth=insert.depth
   }
  })
  const n=S.g.grid?.nodes.find(u=>u.id===id)
  cancel()
  if(n){pick(id);reveal(n)}
 }
 function copy(){
  const source=nodes.filter(n=>(chosen.length?chosen.includes(n.id):n.id===focus)&&n.kind!=='out')
  if(!source.length)return
  const copies=new Map<string,string>()
  const dy=Math.max(...nodes.map(n=>n.y+height(n)))+48-Math.min(...source.map(n=>n.y))
  gridEdit((group,d)=>{
   for(const old of source){
    const pos=source.length===1?freeSpot(nodes,{x:old.x+292,y:old.y},height(old)):{x:old.x,y:old.y+dy}
    const n=addUnit(group,old.kind,clamp(pos.x,-99000,99000),clamp(pos.y,-99000,99000))
    copies.set(old.id,n.id)
    n.on=old.on;n.value=old.value;n.pan=old.pan;n.trim=old.trim
    if(old.fx)n.fx=structuredClone(old.fx)
    if(old.unison)n.unison=structuredClone(old.unison)
    if(old.wave)n.wave=structuredClone(old.wave)
    if(old.cycle)n.cycle=true
    if(old.name)n.name=old.name.slice(0,24)+' 副本'
    if(old.kind==='lfo')n.lfo=structuredClone(unitLfo(g,old))
    if(old.kind==='env')n.env=structuredClone(unitEnv(g,old))
    if(isOp(old.kind)){
     const op=group.ops.find(o=>o.id===n.id)!,prev=group.ops.find(o=>o.id===old.id)!
     op.value=prev.value;op.on=prev.on
    }
   }
   for(const l of grid.links)if(copies.has(l.to)){
    connectGrid(d,copies.get(l.from)??l.from,copies.get(l.to)!,l.port as Port).depth=l.depth
   }
  })
  const ids=[...copies.values()]
  if(!S.g.grid?.nodes.some(n=>n.id===ids[0]))return
  pick(ids[0]);setSelection(ids)
  if(ids.length>1)fit()
  else reveal(S.g.grid.nodes.find(n=>n.id===ids[0])!)
 }
 function erase(id=focus){
  const n=get(id)
  if(n?.kind==='out'&&chosen.length<2){S.message('组输出是固定端口，不能删除');return}
  S.edit((g,p)=>{
   const d=ensureGrid(g)
   if(n){
    for(const key of chosen.includes(id)?chosen:[id]){
     if(get(key)?.kind==='out')continue
     removeUnit(g,key);unlinkTargets(p,g,key)
    }
   }else d.links=d.links.filter(l=>l.id!==id)
  })
  pick('')
 }
 function reset(){
  S.edit((g,p)=>{
   const d=ensureGrid(g)
   d.nodes=d.nodes.filter(u=>u.kind==='out')
   d.links=[];g.ops=[];unlinkTargets(p,g)
   d.nodes[0].x=600;d.nodes[0].y=100
  })
  pick('out')
  setCam({x:stage.current!.clientWidth*.66-600,y:stage.current!.clientHeight/2-190,z:1})
 }
 function join(a:Jack,b:Jack){
  if(!matches(nodes,a,b)){cancel();S.message('请选择同色且兼容的输入与输出',true);return}
  const [from,to]=a.port?[b,a]:[a,b]
  let id=''
  gridEdit((g,d)=>{id=connectGrid(d,from.id,to.id,to.port!).id})
  cancel()
  if(S.g.grid?.links.some(l=>l.id===id))pick(id)
 }
 function menu(pos:Point,at:Point,jack?:Jack){
  const el=stage.current!
  setPopup({pos:{x:clamp(pos.x,6,el.clientWidth-228),y:clamp(pos.y,6,el.clientHeight-322)},at,jack})
 }
 useLayoutEffect(()=>{
  const key=(e:KeyboardEvent)=>{
   if(S.dialog||document.querySelector('dialog[open]')||(e.target as Element)?.closest('input:not([type=range]),textarea,[contenteditable=true]'))return
   if(e.key==='Escape'){cancel();setSelection([])}
   if(e.key==='Home'){e.preventDefault();fit()}
   if((e.key==='Delete'||e.key==='Backspace')&&(line||selected)){e.preventDefault();if(!e.repeat&&!popup&&!jack)erase()}
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'){e.preventDefault();if(!e.repeat)copy()}
  }
  document.addEventListener('keydown',key)
  return ()=>document.removeEventListener('keydown',key)
 })
 function begin(e:PointerEvent,node?:Unit,pin?:Jack){
  if(e.button!==0&&e.button!==1)return
  e.stopPropagation()
  if(jack&&pin){
   if(jackId(jack)===jackId(pin))cancel()
   else join(jack,pin)
   return
  }
  cancel()
  if(pin){setJack(pin);setTip(world(e))}
  if(node&&e.shiftKey){
   const prev=chosen.length?chosen:selected?[selected.id]:[]
   const next=prev.includes(node.id)?prev.filter(id=>id!==node.id):[...prev,node.id]
   setSelection(next);setFocus(next.at(-1)??'');return
  }
  if(!node||!chosen.includes(node.id))setSelection([])
  if(node)setFocus(node.id)
  drag.current={origin:xy(e),cam,node,jack:pin,moved:false}
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
 }
 function move(e:PointerEvent){
  if(jack&&!popup)setTip(world(e))
  const d=drag.current
  if(!d)return
  const {x,y}=sub(xy(e),d.origin)
  if(!d.moved&&Math.hypot(x,y)<3)return
  d.moved=true
  if(d.jack)return
  if(d.node){
   const step=e.altKey?1:12
   setMoving({x:Math.round(x/d.cam.z/step)*step,y:Math.round(y/d.cam.z/step)*step})
  }else setCam({...d.cam,x:d.cam.x+x,y:d.cam.y+y})
 }
 function end(e:PointerEvent){
  const d=drag.current;drag.current=null
  if(!d)return
  if(d.jack&&d.moved){
   const target=document.elementFromPoint(e.clientX,e.clientY)
   const id=target?.closest<HTMLElement>('[data-jack]')?.dataset.jack
   const dest=jacks.find(j=>jackId(j)===id)
   if(dest)join(d.jack,dest)
   else if(target?.closest('.ge-node')||!target?.closest('.ge-stage'))cancel()
   else menu(local(e),world(e),d.jack)
  }else if(d.node&&moving){
   S.placeNodes(d=>{for(const n of d.nodes){const loc=get(n.id);n.x=loc.x;n.y=loc.y}})
   setMoving(null)
  }else if(!d.node&&!d.jack&&!d.moved)setFocus('')
 }
 function pin(n:Unit,j:Jack){
  const t=j.port?portInfo[j.port][1]:output(n.kind)!
  const connected=grid.links.some(l=>j.port?l.to===n.id&&l.port===j.port:l.from===n.id)
  const id=jackId(j),name=label(n,j.port)
  return <button key={id} data-jack={id} aria-label={name} title={name} style={{top:portY(n.kind,j.port),'--pin':palette[t]}}
   class={'bp-pin '+(j.port?'in':'out')+(connected?' linked':'')+(jack?jackId(jack)===id?' pending':matches(nodes,jack,j)?' valid':' dim':'')}
   onPointerDown={e=>begin(e,undefined,j)} onClick={e=>{if(!e.detail){if(jack)join(jack,j);else setJack(j)}}}>
   <i/><span>{j.port?portInfo[j.port][0]:t==='audio'?'音频':t==='partial'?'分音':'控制'}</span>
  </button>
 }
 function node(n:Unit,i:number){
  const main=primary(n)
  const enabled=isOp(n.kind)?g.ops.find(o=>o.id===n.id)?.on:n.on
  return <div key={n.id} class={'bp-node ge-node'+(focus===n.id||chosen.includes(n.id)?' selected':'')+(enabled?'':' bypass')} data-unit={n.id} data-type={n.kind}
   style={{left:n.x,top:n.y,width,height:height(n),'--tint':tint(n.kind)}} onPointerDown={e=>{e.stopPropagation();pick(n.id)}}
   onContextMenu={e=>{e.stopPropagation();e.preventDefault();pick(n.id)}}>
   <div class="bp-title" onPointerDown={e=>{if(!(e.target as Element).closest('button'))begin(e,n)}}>
    <NodeIcon kind={n.kind}/><b title={title(n.kind)}>{nodeName(n)}</b><small>{n.unison&&n.unison.count>1?'×'+n.unison.count:String(i+1).padStart(2,'0')}</small>
    {n.kind!=='out'&&<Toggle n={n}/>}
   </div>
   {jacks.filter(j=>j.id===n.id).map(j=>pin(n,j))}
   <div class="ge-preview"><Preview n={n}/></div>
   {main&&<div class="ge-inline"><div class="row between"><span>{main.label}</span><NumberField {...main}/></div><Slider {...main} mini/></div>}
   {n.kind==='out'&&!grid.links.some(w=>w.to===n.id&&w.port==='audio')&&<span class="ge-silent">未接音频</span>}
  </div>
 }
 const start=jack&&get(jack.id)?at(get(jack.id),jack.port):null
 // Long sends can share a source and overlap the hit area of a short patch.
 // Paint the nearest connections last, without changing audio summation order.
 const drawOrder=grid.links.map(c=>{
  const a=at(get(c.from)),b=at(get(c.to),c.port as Port)
  return {c,span:Math.hypot(a.x-b.x,a.y-b.y)}
 }).sort((a,b)=>b.span-a.span)
 const choices=kindList.filter(k=>!popup?.jack||(popup.jack.port?possible(k,popup.jack.port):ports(k).some(p=>possible(get(popup.jack!.id).kind,p))))
 return <main class={'grid-editor'+(catalog?'':' no-catalog')+(details?'':' no-details')}>
  {catalog&&<Library add={k=>add(k)}/>}
  <section class="bp-board panel">
   <div class="bp-top row">
    <IconButton name="节点库" active={catalog} click={()=>setCatalog(!catalog)}><PanelLeft/></IconButton>
    <button class="mini" onClick={()=>goto('blueprint')}><ArrowLeft size={14}/>蓝图</button><ChevronRight size={14}/>
    <Select title="编辑分音组" cls="tiny" value={g.id} set={id=>S.chooseGroup(id)} options={groups()}/>
    <div class="row gap3">
     <IconButton name="清空组内节点" click={()=>{cancel();setPopup({clear:true,pos:{x:12,y:12},at:{x:0,y:0}})}}><Trash2/></IconButton>
     <IconButton name="整理节点" click={()=>{S.placeNodes(arrange);fit()}}><LayoutGrid/></IconButton>
     <IconButton name="缩小节点图" click={()=>zoom(.8)}><Minus/></IconButton>
     <button class="num" onClick={()=>zoom(1/cam.z)}>{pct(cam.z)}</button>
     <IconButton name="放大节点图" click={()=>zoom(1.25)}><Plus/></IconButton>
     <IconButton name="全览节点" click={fit}><Maximize/></IconButton>
     <IconButton name="节点参数" active={details} click={()=>setDetails(!details)}><PanelRight/></IconButton>
    </div>
   </div>
   <div class="bp-stage ge-stage" ref={stage} style={{backgroundPosition:cam.x+'px '+cam.y+'px',backgroundSize:24*cam.z+'px '+24*cam.z+'px'}}
    onPointerDown={e=>begin(e)} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel}
    onDragOver={e=>{if(e.dataTransfer?.types.includes(mime))e.preventDefault()}}
    onDrop={e=>{const k=dragged(e);if(k){e.preventDefault();add(k,world(e))}}}
    onContextMenu={e=>{e.preventDefault();cancel();if(!jack)menu(local(e),world(e))}}>
    <div class="bp-world" style={{transform:`translate(${cam.x}px,${cam.y}px) scale(${cam.z})`}}>
     <svg class="bp-wires" width="1" height="1">
      {drawOrder.map(({c})=>{
       const d=curve(c,nodes,grid.links),color=palette[portInfo[c.port as Port][1]]
       return <g key={c.id} data-cord={c.id} data-to={c.to} data-from={c.from} data-port={c.port}
        class={'bp-wire'+(line===c?' selected':'')} style={{color}}
        onPointerDown={e=>{e.stopPropagation();if(!e.button)pick(c.id)}}
        onContextMenu={e=>{e.stopPropagation();e.preventDefault();erase(c.id)}}
        onDragOver={e=>{if(e.dataTransfer?.types.includes(mime)){e.preventDefault();e.currentTarget.classList.add('receiving')}}}
        onDragLeave={e=>e.currentTarget.classList.remove('receiving')}
        onDrop={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.classList.remove('receiving');const k=dragged(e);if(k)add(k,world(e),undefined,c)}}>
        <title>{cableName(grid,c)}</title>
        <path class="hit" d={d}/><path class="cord" d={d}/>
       </g>
      })}
      {start&&tip&&jack&&<path d={jack.port?path(tip,start):path(start,tip)} fill="none" stroke={jack.port?palette[portInfo[jack.port][1]]:tint(get(jack.id).kind)} stroke-width="3" pointer-events="none"/>}
     </svg>
     {nodes.map(node)}
    </div>
    {popup&&<div class="panel ge-menu" style={{left:popup.pos.x,top:popup.pos.y}} onPointerDown={e=>e.stopPropagation()} onContextMenu={e=>{e.stopPropagation();e.preventDefault();cancel()}}>
     <div class="row between"><b>{popup.clear?'清空当前组？':popup.jack?'添加并连接':'添加节点'}</b><IconButton name="关闭菜单" click={cancel}><X/></IconButton></div>
     {popup.clear?<><p class="hint">保留组输出，移除组内其他节点、连线及指向这些处理器的调制。可以撤销。</p><button class="action danger" onClick={reset}>清空并重新搭建</button></>:
     <div class="ge-catalog">{choices.map(k=><button style={{'--ink2':tint(k)}} onClick={()=>add(k,popup.at,popup.jack)}><NodeIcon kind={k}/>{title(k)}<Plus size={13}/></button>)}</div>}
    </div>}
   </div>
   <div class="bp-status row"><MousePointer2 size={14}/><span>{jack?'拖到同色端口，或在空白处松开创建节点':chosen.length>1?'已选择 '+chosen.length+' 个节点 · 拖动标题移动 · Ctrl+D 复制 · Delete 删除':'拖端口接线 · 右键断线 · Shift 多选 · Ctrl+D 复制'}</span>
    <select aria-label="选择组内连线" value="" onChange={e=>{pick(e.currentTarget.value);e.currentTarget.value=''}}><option value="" disabled>{nodes.length} 节点 · {grid.links.length} 线</option>{grid.links.map(w=><option value={w.id}>{cableName(grid,w)}</option>)}</select>
   </div>
  </section>
  {details&&<Details key={focus} grid={grid} n={selected} c={line} focus={pick} erase={()=>erase()} copy={copy}/>}
 </main>
}
