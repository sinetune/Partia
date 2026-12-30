import {type Cord,type Unit,type Port,type Grid,type Kind,ports,portInfo,output,title,isOp} from '../dsp/grid'
import {clamp,OPS} from '../dsp/model'
import {type Point,path,palette} from './patchbay'

export const width=210
export const height=(u:Unit)=>Math.max(u.kind==='chord'?194:128,94+ports(u.kind).length*26)
export const tint=(k:Kind)=>palette[output(k)??'audio']
export const categories:[string,Kind[]][]=[
 ['声源',['source','osc','tone','residue','receive']],
 ['调制',['env','lfo','gate','velocity','key','macro','random','constant','math']],
 ['分音处理',['chord','phaser',...Object.keys(OPS) as Kind[]]],
 ['滤波与效果',['svf','eq','chorus','delay','filter','drive']],
 ['音频',['mix','vca','balance']]
]
export const kindList=categories.flatMap(([,k])=>k)
export type Jack={id:string;port?:Port}
export const jackId=(j:Jack)=>j.id+':'+(j.port??'send')
export const portY=(k:Kind,p?:Port)=>54+(p?ports(k).indexOf(p)*26:0)
export const at=(u:Unit,p?:Port)=>({x:u.x+(p?0:width),y:u.y+portY(u.kind,p)})
export const label=(u:Unit,p?:Port)=>title(u.kind)+(p?' · '+portInfo[p][0]+'输入':' · 输出')
export const possible=(kind:Kind,p:Port)=>output(kind)===portInfo[p][1]&&(p!=='tap'||kind==='osc')
export function matches(nodes:Unit[],a:Jack,b:Jack){
 if(a.id===b.id||!!a.port===!!b.port)return false
 const from=nodes.find(n=>n.id===(a.port?b:a).id)
 return !!from&&possible(from.kind,(a.port??b.port)!)
}
export const freeSpot=(nodes:Unit[],pos:Point,h:number)=>{
 let x=clamp(Math.round(pos.x/12)*12,-96000,96000),y=clamp(Math.round(pos.y/12)*12,-96000,96000)
 const overlaps=(x:number,y:number)=>nodes.some(n=>x<n.x+width+26&&x+width+26>n.x&&y<n.y+height(n)+22&&y+h+22>n.y)
 if(!overlaps(x,y))return {x,y}
 const all=nodes.flatMap(n=>[
  {x:n.x,y:n.y+height(n)+36},{x:n.x,y:n.y-h-36},
  {x:n.x+292,y:n.y},{x:n.x-292,y:n.y}
 ])
 const distance=(p:Point)=>Math.hypot(p.x-x,p.y-y)
 return all.filter(p=>!overlaps(p.x,p.y)).sort((a,b)=>distance(a)-distance(b))[0]??{x,y}
}
export function arrange(grid:Grid){
 const ranks=new Map<string,number>()
 function depth(id:string):number{
  if(ranks.has(id))return ranks.get(id)!
  const d=Math.max(0,...grid.links.filter(l=>l.to===id).map(l=>1+depth(l.from)))
  ranks.set(id,d);return d
 }
 grid.nodes.forEach(n=>depth(n.id))
 for(let i=0;i<=Math.max(...ranks.values());i++){
  const col=grid.nodes.filter(n=>depth(n.id)===i)
  let y=-col.reduce((s,u)=>s+height(u)+48,0)/2
  for(const n of col){n.x=i*310;n.y=y;y+=height(n)+48}
 }
}
export function curve(c:Cord,nodes:Unit[],links:Cord[]){
 const src=nodes.find(u=>u.id===c.from)!,dst=nodes.find(u=>u.id===c.to)!
 const a=at(src),b=at(dst,c.port as Port)
 const obstacles=nodes.filter(u=>u.x+width>Math.min(a.x+32,b.x-32)&&u.x<Math.max(a.x+32,b.x-32))
 if(b.x>a.x+44&&!obstacles.some(n=>n.y-12<Math.max(a.y,b.y)&&n.y+height(n)+12>Math.min(a.y,b.y)))return path(a,b)
 const step=links.filter(l=>l.from===c.from).findIndex(l=>l.id===c.id)
 const offset=16+(step%3)*7
 const ys=obstacles.flatMap(u=>[u.y-offset,u.y+height(u)+offset])
 const center=(a.y+b.y)/2
 const lane=[center,...ys].filter(y=>obstacles.every(n=>y<=n.y-10||y>=n.y+height(n)+10))
  .sort((x,y)=>Math.abs(x-center)-Math.abs(y-center))[0]??center
 // Leave the middle of a short neighbouring cable clear for drag-insertion.
 const x=a.x+Math.min(offset+6,Math.max(16,(b.x-a.x)*.24)),x2=b.x-offset-10
 const points=[a,{x,y:a.y},{x,y:lane},{x:x2,y:lane},{x:x2,y:b.y},b]
 let d='M'+a.x+' '+a.y
 for(let i=1;i<points.length-1;i++){
  const p=points[i],bend=(q:Point)=>{
   const dx=q.x-p.x,dy=q.y-p.y,s=Math.min(.48,13/(Math.hypot(dx,dy)||1))
   return (p.x+dx*s)+' '+(p.y+dy*s)
  }
  d+=' L'+bend(points[i-1])+' Q'+p.x+' '+p.y+' '+bend(points[i+1])
 }
 return d+' L'+b.x+' '+b.y
}
