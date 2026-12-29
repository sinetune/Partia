import {type Patch,type Group,type Placement,type RouteKind,type OpKind,clamp,makeOp,uid,route,includes,MAX_ROUTES,MAX_GROUPS,group} from '../dsp/model'
import {ordered} from '../dsp/graph'

export type Point={x:number;y:number}
export type Socket='partial'|'control'|'audio'|'mod'
export type Pin={key:string;side:'in'|'out';type:Socket;op?:string}
export type Block=Placement&{w:number;h:number;group?:Group}
export type Cable={id:string;a:Pin;b:Pin;kind:RouteKind|'partial'|'direct';on:boolean}
export const keyOf=(g:Group)=>'g:'+g.id
export const pinId=(a:Pin)=>[a.key,a.side,a.type,a.op??''].join('/')
export const palette={partial:'#72e2c5',control:'#bb9cff',audio:'#ffb578',mod:'#81bcff'}
export const labels={partial:'分音',control:'控制',audio:'音频',mod:'调制'}
export const sockets:Socket[]=['partial','control','mod','audio']
export const offset=(n:Block,t:Socket)=>n.group?56+sockets.indexOf(t)*29:n.key==='in'?78:86
export function pinY(n:Block,p:Pin){
 const index=n.group?.ops.findIndex(o=>o.id===p.op)??-1
 return index<0?offset(n,p.type):190+index*46
}
export function anchor(n:Block,a:Pin){
 return {x:n.x+(a.side==='out'?n.w:0),y:n.y+pinY(n,a)}
}
export function path(a:Point,b:Point){
 const dx=clamp(Math.abs(b.x-a.x)*.47,44,250)
 if(a.x>b.x-20){
  const y=(a.y+b.y)/2+(Math.abs(a.y-b.y)<90?124:0)
  return `M${a.x} ${a.y} C${a.x+85} ${a.y} ${a.x+85} ${y} ${a.x} ${y} H${b.x} C${b.x-85} ${y} ${b.x-85} ${b.y} ${b.x} ${b.y}`
 }
 return `M${a.x} ${a.y} C${a.x+dx} ${a.y} ${b.x-dx} ${b.y} ${b.x} ${b.y}`
}
/** A short cubic for unobstructed links, rounded detours through free horizontal lanes otherwise. */
export function trace(c:Cable,lines:Cable[],nodes:Block[]){
 const from=nodes.find(n=>n.key===c.a.key)!,to=nodes.find(n=>n.key===c.b.key)!
 const a=anchor(from,c.a),b=anchor(to,c.b)
 const peers=lines.filter(l=>pinId(l.a)===pinId(c.a)&&pinId(l.b)===pinId(c.b))
 const lane=(peers.indexOf(c)-(peers.length-1)/2)*30
 const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2+lane}
 const forward=b.x>a.x+52
 const left=a.x+Math.min(54,forward?(b.x-a.x)/4:54),right=b.x-Math.min(54,forward?(b.x-a.x)/4:54)
 const obstacles=nodes.filter(n=>n.x<Math.max(left,right)&&n.x+n.w>Math.min(left,right))
 const blocked=obstacles.some(n=>n.y<Math.max(a.y,b.y,mid.y)+10&&n.y+n.h>Math.min(a.y,b.y,mid.y)-10)
 if(forward&&!blocked){
  const d=peers.length===1?path(a,b):path(a,mid)+' '+path(mid,b)
  return {d,mid}
 }
 const candidates=[mid.y,...obstacles.flatMap(n=>[n.y-18,n.y+n.h+18])]
 const free=candidates.filter(y=>obstacles.every(n=>y<=n.y-12||y>=n.y+n.h+12))
 const y=free.sort((x,y)=>Math.abs(x-mid.y)-Math.abs(y-mid.y))[0]??mid.y
 mid.y=y
 const points=[a,{x:left,y:a.y},{x:left,y},{x:right,y},{x:right,y:b.y},b]
 let d='M'+a.x+' '+a.y
 for(let i=1;i<points.length-1;i++){
  const q=points[i]
  const bend=(t:Point)=>{
   const dx=t.x-q.x,dy=t.y-q.y,k=Math.min(.45,18/(Math.hypot(dx,dy)||1))
   return (q.x+k*dx)+' '+(q.y+k*dy)
  }
  d+=' L'+bend(points[i-1])+' Q'+q.x+' '+q.y+' '+bend(points[i+1])
 }
 return {d:d+' L'+b.x+' '+b.y,mid}
}

export function blocks(p:Patch,reset=false,open:string[]=[]){
 const ranks=new Map<string,number>()
 for(const g of ordered(p)){
  const parents=[g.source,...p.routes.filter(r=>r.on&&r.to===g.id).map(r=>r.from)]
  ranks.set(g.id,1+Math.max(0,...parents.map(id=>ranks.get(id)??0)))
 }
 const last=Math.max(...ranks.values())
 const nodes:Block[]=[{key:'in',x:0,y:-97,w:216,h:194}]
 for(let i=1;i<=last;i++){
  const col=p.groups.filter(g=>ranks.get(g.id)===i)
  const heights=col.map(g=>174+(open.includes(g.id)?g.ops.length*46:0))
  let y=-(heights.reduce((a,b)=>a+b,0)+36*(col.length-1))/2
  col.forEach((g,j)=>{
   nodes.push({key:keyOf(g),group:g,w:276,h:heights[j],x:340+(i-1)*424,y})
   y+=heights[j]+36
  })
 }
 nodes.push({key:'out',x:340+last*424-24,y:-97,w:216,h:194})
 if(!reset&&p.layout){
  const placed:Block[]=[]
  for(const n of nodes){
   const pos=p.layout.find(x=>x.key===n.key)
   if(pos){Object.assign(n,pos);placed.push(n)}
  }
  for(const n of nodes)if(!placed.includes(n)){
   while(placed.some(b=>b.x<n.x+n.w+30&&n.x<b.x+b.w+30&&b.y<n.y+n.h+20&&n.y<b.y+b.h+20))n.y+=202
   placed.push(n)
  }
  // Expansion is temporary. Do not obscure a lower rack on a manually placed canvas.
  if(open.length){
   const sorted=[...nodes].sort((a,b)=>a.y-b.y)
   const moved=new Set<Block>()
   sorted.forEach((n,i)=>{
    for(const b of sorted.slice(0,i)){
     if((b.h>174&&b.group||moved.has(b))&&n.x<b.x+b.w+20&&b.x<n.x+n.w+20&&n.y<b.y+b.h+36){
      n.y=b.y+b.h+36;moved.add(n)
     }
    }
   })
  }
 }
 return nodes
}
export const positions=(nodes:Block[])=>nodes.map(({x,y,key})=>({x,y,key}))
export function cables(p:Patch,open:string[]=[]){
 const lines:Cable[]=[]
 function line(id:string,from:string,to:string,type:Socket,kind:Cable['kind'],on=true){
  lines.push({id,a:{key:from,side:'out',type},b:{key:to,side:'in',type},kind,on})
 }
 const solo=p.groups.some(g=>g.active&&g.solo)
 for(const g of p.groups){
  line('src:'+g.id,g.source?'g:'+g.source:'in',keyOf(g),'partial','partial',g.active)
  if(g.output)line('bus:'+g.id,keyOf(g),'out','audio','direct',g.active&&!g.mute&&(!solo||g.solo))
 }
 for(const r of p.routes){
  line('r:'+r.id,'g:'+r.from,'g:'+r.to,r.kind==='control'||r.kind==='audio'?r.kind:'mod',r.kind,r.on)
  if(r.kind==='control'&&r.target==='module'&&open.includes(r.to))lines[lines.length-1].b.op=r.module
 }
 return lines
}
export function compatible(a:Pin,b:Pin){
 return a.side!==b.side&&a.type===b.type&&(a.key!==b.key||a.type==='control')
}
export function wire(p:Patch,start:Pin,end:Pin){
 if(!compatible(start,end))throw Error('请连接同色的输入和输出。只有控制信号可以接回本组。')
 const [a,b]=start.side==='out'?[start,end]:[end,start]
 const from=a.key.slice(2),to=b.key.slice(2)
 if(b.key==='out'){
  p.groups.find(g=>g.id===from)!.output=true
  return 'bus:'+from
 }
 if(a.type==='partial'){
  p.groups.find(g=>g.id===to)!.source=from
  return 'src:'+to
 }
 if(p.routes.length>=MAX_ROUTES)throw Error('最多可连接 16 条路由')
 const r=route(from,to,a.type==='mod'?'pm':a.type)
 r.single=p.partials.find(x=>includes(p.groups.find(g=>g.id===from)!,x.id))?.id??1
 if(b.op){
  if(!p.groups.find(g=>g.id===to)?.ops.some(o=>o.id===b.op))throw Error('目标模块已移除')
  r.target='module';r.module=b.op;r.depth=.15
 }
 p.routes.push(r)
 return 'r:'+r.id
}
export function grow(p:Patch,start:Pin,at:Point,kind?:RouteKind){
 if(p.groups.length>=MAX_GROUPS)throw Error('最多可放置 8 个分音组')
 const color=Array.from({length:MAX_GROUPS},(_,i)=>i).find(i=>!p.groups.some(g=>g.color===i))!
 const fresh=group('分音组 '+(p.groups.length+1),1,512,color)
 fresh.noise=0
 const next:Pin={key:keyOf(fresh),side:start.side==='in'?'out':'in',type:start.type}
 const existing=blocks(p),layout=positions(existing)
 p.groups.push(fresh)
 const id=wire(p,start,next)
 const link=p.routes.find(r=>'r:'+r.id===id)
 if(link&&kind&&start.type==='mod'){
  link.kind=kind;link.depth=route(link.from,link.to,kind).depth
 }
 if(start.side==='in'&&start.key!=='out')fresh.output=false
 const x=clamp(at.x-(next.side==='in'?0:276),-99000,99000)
 const ideal=at.y-56-sockets.indexOf(start.type)*29
 const neighbors=existing.filter(b=>x<b.x+b.w+32&&x+308>b.x)
 const candidates=[ideal,...neighbors.flatMap(b=>[b.y-210,b.y+b.h+36])]
 const y=candidates.filter(y=>neighbors.every(b=>y<=b.y-200||y>=b.y+b.h+26)).sort((a,b)=>Math.abs(a-ideal)-Math.abs(b-ideal))[0]
 layout.push({key:next.key,x,y:clamp(y,-99000,99000)})
 p.layout=layout
 return fresh.id
}
export function cut(p:Patch,c:Cable){
 const id=c.id.slice(c.id.indexOf(':')+1)
 if(c.kind==='direct')p.groups.find(g=>g.id===id)!.output=false
 else if(c.kind==='partial'){
  if(c.a.key==='in')throw Error('这是默认分音输入。可拖入其他组的分音替换，或关闭该组。')
  p.groups.find(g=>g.id===id)!.source=''
 }else p.routes=p.routes.filter(r=>r.id!==id&&r.path!==id)
}
export type Tool={kind:OpKind;group?:string;id?:string}
export function insert(p:Patch,t:Tool,dest:string,index:number,copy=false){
 const target=p.groups.find(g=>g.id===dest)!
 const source=p.groups.find(g=>g.id===t.group)
 if(source?.grid||target.grid)throw Error('请在组内节点中编辑自定义接线')
 const i=source?.ops.findIndex(o=>o.id===t.id)??-1
 if(source&&i<0)throw Error('原模块已移除')
 const op=source?{...source.ops[i]}:makeOp(t.kind)
 if(source&&!copy){
  if(source===target&&index>i)index--
  source.ops.splice(i,1)
  // Copied groups in older patches can share local module IDs.
  if(target.ops.some(o=>o.id===op.id))op.id=uid()
  for(const r of p.routes)if(r.to===source.id&&r.target==='module'&&r.module===t.id){
   r.to=dest;r.module=op.id
  }
 }else if(copy)op.id=uid()
 if(target.ops.length>=24)throw Error('每组最多放入 24 个模块')
 target.ops.splice(index,0,op)
}

/** Clone a selection as one transaction. Inputs from outside stay shared.
 * Internal dependencies and modulation depth targets follow the cloned IDs. */
export function duplicate(p:Patch,ids:string[]){
 const source=p.groups.filter(g=>ids.includes(g.id))
 if(!source.length||source.length+p.groups.length>MAX_GROUPS)throw Error('复制后会超过 8 个组')
 const links=p.routes.filter(r=>ids.includes(r.to))
 if(links.length+p.routes.length>MAX_ROUTES)throw Error('复制后会超过 16 条路由')
 const groupIds=new Map(source.map(g=>[g.id,uid()]))
 const routeIds=new Map(links.map(r=>[r.id,uid()]))
 const nodes=blocks(p),layout=positions(nodes)
 const top=Math.min(...nodes.filter(n=>n.group&&ids.includes(n.group.id)).map(n=>n.y))
 const dy=Math.max(...nodes.map(n=>n.y+n.h))+36-top
 for(const g of source){
  const clone:Group=JSON.parse(JSON.stringify(g))
  clone.id=groupIds.get(g.id)!
  clone.source=groupIds.get(g.source)??g.source
  clone.color=Array.from({length:MAX_GROUPS},(_,i)=>i).find(c=>!p.groups.some(g=>g.color===c))!
  clone.name=g.name.slice(0,28)+' 副本'
  p.groups.push(clone)
  const old=layout.find(n=>n.key===keyOf(g))!
  layout.push({...old,key:keyOf(clone),y:clamp(old.y+dy,-99000,99000)})
 }
 for(const r of links)p.routes.push({...r,edits:{...r.edits},id:routeIds.get(r.id)!,from:groupIds.get(r.from)??r.from,to:groupIds.get(r.to)!,path:routeIds.get(r.path)??r.path})
 p.layout=layout
 return [...groupIds.values()]
}
