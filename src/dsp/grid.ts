import {type Env,type LFO,type OpKind,type Op,type Group,OPS,uid,lfo,makeOp,clamp} from './model'
import {defaults,isProcessor,processorNames,type Processor} from './processors'
import type {Unison,UnisonPlan} from './unison'
import type {WaveSpec,WaveBank} from './wave-read'
import type {CyclePlan} from './cycles'
import {validIntervals} from './chord'
export {defaultUnison,type Unison} from './unison'

export const names={
 ...processorNames,
 source:'分音源',osc:'加法振荡器',tone:'波表振荡器',env:'ADSR 包络',lfo:'LFO',
 velocity:'力度',key:'键盘跟踪',macro:'全局宏',random:'随机值',gate:'门信号',constant:'常量',math:'乘加',
 mix:'混音',vca:'VCA',balance:'声像',filter:'低通滤波',drive:'饱和',residue:'B 残差',receive:'跨组音频',out:'组输出'
}
export type Kind=keyof typeof names|OpKind
export type Signal='partial'|'control'|'audio'
export interface Unit {
 fx?:Processor
 unison?:Unison
 wave?:WaveSpec
 cycle?:boolean
 id:string;name?:string;kind:Kind;x:number;y:number;value:number;pan:number;trim:number;on:boolean
 env?:Env;lfo?:LFO
}
export interface Cord {id:string;from:string;to:string;port:string;depth:number}
export interface Grid {nodes:Unit[];links:Cord[]}
export const MAX_NODES=64,MAX_CORDS=160
export const isOp=(k:Kind):k is OpKind=>Object.hasOwn(OPS,k)
export const title=(k:Kind)=>isOp(k)?OPS[k].name:names[k]
export const nodeName=(n:Unit)=>n.name||title(n.kind)
export const unitEnv=(g:Group,u:Unit)=>u.env??g.env
export const unitLfo=(g:Group,u:Unit)=>u.lfo??g.lfo
export const controlKinds:Kind[]=['env','lfo','gate','key','macro','random','velocity','constant','math']
export const isPartialFX=(k:Kind)=>k==='phaser'||k==='chord'
export const output=(k:Kind):Signal|null=>k==='out'?null:k==='source'||isPartialFX(k)||isOp(k)?'partial':controlKinds.includes(k)?'control':'audio'
export const portInfo={
 width:['宽度','control',.25,''],offset:['偏移','control',.5,' 周'],speed:['扫描速度','control',.5,' Hz'],
 spacing:['间距','control',1,' oct'],wet:['干湿比','control',.5,''],
 cutoff:['频率','control',2,' oct'],resonance:['共振 Q','control',1,' Q'],boost:['提升','control',6,' dB'],
 depth:['深度','control',2,' ms'],spread:['左右相差','control',.25,' 周'],
 time:['延迟时间','control',50,' ms'],feedback:['反馈','control',.2,''],damping:['高频阻尼','control',1,' oct'],
 partial:['分音','partial',1,''],audio:['音频','audio',1,''],tap:['调制发送','audio',1,''],
 trigger:['门控','control',1,''],amp:['振幅','control',1,''],gain:['增益','control',6,' dB'],pitch:['音高','control',100,' ct'],
 pan:['声像','control',.5,''],position:['位置','control',.2,''],morph:['变形','control',.35,''],
 index:['调制量','control',.5,''],rate:['速率','control',1,' Hz'],amount:['参数','control',.15,''],
 frame:['波表位置','control',.5,''],warp:['Warp 量','control',.5,''],spectrum:['频谱量','control',.5,''],
 fm:['FM','audio',110,' Hz'],pm:['PM','audio',1,' rad'],am:['AM','audio',1,''],rm:['RM','audio',1,''],
 a:['输入 A','control',1,''],b:['输入 B','control',1,''],add:['偏移','control',1,'']
} as const
export type Port=keyof typeof portInfo
export function ports(k:Kind):Port[]{
 if(isOp(k))return ['partial','amount']
 switch(k){
  case 'chord':return ['partial','wet']
  case 'phaser':return ['partial','width','offset','speed','spacing','wet']
  case 'svf':return ['audio','cutoff','resonance','wet']
  case 'eq':return ['audio','cutoff','resonance','boost']
  case 'chorus':return ['audio','rate','depth','spread','wet']
  case 'delay':return ['audio','time','feedback','damping','wet']
  case 'source':return ['pitch','gain','pan','morph','position']
  case 'osc':return ['partial','amp','pitch','pan','gain','fm','pm','am','rm']
  case 'tone':return ['amp','pitch','pan','gain','fm','pm','am','rm','frame','spectrum','warp']
  case 'residue':return ['partial','amp','gain']
  case 'out':return ['audio','partial','tap','index']
  case 'env':return ['trigger']
  case 'lfo':return ['rate','trigger']
  case 'math':return ['a','b','add']
  case 'mix':return ['audio','gain']
  case 'vca':return ['audio','amp','gain']
  case 'balance':return ['audio','pan']
  case 'filter':case 'drive':return ['audio','amount']
  default:return []
 }
}
export const limits=(port:string):[number,number,number]=>{
 switch(port){
  case 'time':return [-1000,1000,.1]
  case 'cutoff':case 'damping':case 'spacing':return [-10,10,.01]
  case 'boost':return [-36,36,.1]
  case 'depth':case 'resonance':case 'speed':return [-20,20,.01]
  case 'pitch':return [-4800,4800,1]
  case 'gain':return [-96,48,.1]
  case 'fm':return [-8000,8000,1]
  case 'pm':return [-24,24,.01]
  case 'rate':return [-40,40,.01]
  default:return [-4,4,.01]
 }
}
export function unit(kind:Kind,x=0,y=0,id=uid()):Unit{
 const n:Unit={kind,id,x,y,pan:0,trim:0,on:true,value:kind==='filter'?1700:kind==='drive'?2:kind==='constant'?1:0}
 if(isProcessor(kind))n.fx=structuredClone(defaults[kind])
 if(kind==='lfo'&&id!=='lfo')n.lfo={...lfo(),active:true}
 if(kind==='env'&&id!=='env')n.env={a:.01,d:.32,s:.75,r:.28}
 return n
}
export function initialGrid(g:Group):Grid{
 const nodes:Unit[]=[],links:Cord[]=[]
 const add=(k:Kind,x:number,y:number,id:string=k)=>{nodes.push(unit(k,x,y,id));return id}
 const link=(from:string,to:string,port:Port,depth:number=portInfo[port][2])=>links.push({id:'w'+links.length,from,to,port,depth})
 let prev=add('source',292,0)
 add('lfo',0,0)
 let x=584
 for(const op of g.ops){
  const next=add(op.kind,x,0,op.id)
  link(prev,next,'partial');prev=next;x+=292
 }
 add('env',0,220)
 add('osc',x,0);add('residue',x,364);add('receive',292,364)
 add('out',x+292,76)
 link(prev,'osc','partial');link('env','osc','amp')
 link(prev,'residue','partial');link('env','residue','amp')
 link('osc','out','audio');link('residue','out','audio');link('receive','out','audio')
 link(prev,'out','partial')
 const o=g.lfo
 if(o.active&&['gain','pitch','pan','morph','position','index'].includes(o.target))
  link('lfo',o.target==='index'?'out':'source',o.target as Port,o.depth)
 return {nodes,links}
}
export const ensureGrid=(g:Group)=>g.grid??(g.grid=initialGrid(g))
export function addUnit(g:Group,kind:Kind,x:number,y:number){
 const grid=ensureGrid(g)
 if(grid.nodes.length>=MAX_NODES)throw Error('每组最多 64 个节点')
 if(kind==='out')throw Error('组输出已存在')
 const id=(kind==='lfo'||kind==='env')&&!grid.nodes.some(n=>n.id===kind)?kind:uid()
 const n=unit(kind,x,y,id)
 if(id==='env')g.env={a:.01,d:.32,s:.75,r:.28}
 if(id==='lfo')g.lfo=lfo()
 if((isOp(kind)||isPartialFX(kind))&&g.ops.length+grid.nodes.filter(n=>isPartialFX(n.kind)).length>=24)throw Error('每组最多 24 个分音处理器')
 if(isOp(kind)){
  g.ops.push({...makeOp(kind),id})
 }
 grid.nodes.push(n)
 return n
}
export function removeUnit(g:Group,id:string){
 const grid=ensureGrid(g)
 if(grid.nodes.find(n=>n.id===id)?.kind==='out')throw Error('组输出是固定端口')
 grid.nodes=grid.nodes.filter(n=>n.id!==id)
 grid.links=grid.links.filter(l=>l.from!==id&&l.to!==id)
 g.ops=g.ops.filter(o=>o.id!==id)
}
export function connectGrid(grid:Grid,from:string,to:string,port:Port){
 const old=grid.links.find(l=>l.from===from&&l.to===to&&l.port===port)
 if(old)return old
 if(port==='partial'||port==='tap')grid.links=grid.links.filter(l=>l.to!==to||l.port!==port)
 const link={id:uid(),from,to,port,depth:portInfo[port][2]}
 grid.links.push(link)
 return link
}
export interface Feed {src:number;depth:number}
export interface Step {sustain?:boolean;toOutput?:boolean;tail?:boolean;u:Unit;op?:Op;stack?:UnisonPlan;cycles?:CyclePlan;waveBank?:WaveBank;rows:number;chordRatios?:number[];inputs:Partial<Record<Port,Feed[]>>}
export interface Program {
 steps:Step[];control:number;bus:number;tap:number;primaryEnv:number;primaryLfo:number
 release:number;oscillators:number;tones:number;cost:number;signature:string
}
export function compileGrid(g:Group,inheritedRows=1):Program{
 const grid=g.grid??initialGrid(g)
 if(grid.nodes.length>MAX_NODES||grid.links.length>MAX_CORDS)throw Error('组内节点或连接超出上限')
 const nodes=new Map(grid.nodes.map(n=>[n.id,n]))
 if(g.ops.length+grid.nodes.filter(n=>isPartialFX(n.kind)).length>24)throw Error('每组最多 24 个分音处理器')
 if(nodes.size!==grid.nodes.length||new Set(grid.links.map(l=>l.id)).size!==grid.links.length)throw Error('组内编号重复')
 if(grid.nodes.filter(n=>n.kind==='out').length!==1)throw Error('需要一个组输出')
 const incoming=new Map<string,Cord[]>()
 for(const n of nodes.values()){
  if(!isOp(n.kind)&&!Object.hasOwn(names,n.kind))throw Error('未知节点类型')
  if(isProcessor(n.kind)?n.fx?.kind!==n.kind:!!n.fx)throw Error('节点类型与处理参数不匹配')
  if((n.kind==='env'&&n.id!=='env'&&!n.env)||(n.kind==='lfo'&&n.id!=='lfo'&&!n.lfo))throw Error('控制节点缺少参数')
  if((n.id==='env'||n.id==='lfo')&&n.id!==n.kind)throw Error('保留节点编号错误')
  if(!Number.isFinite(n.x+n.y+n.value+n.trim+n.pan))throw Error('节点参数无效')
  incoming.set(n.id,[])
 }
 if(g.ops.length!==grid.nodes.filter(n=>isOp(n.kind)).length)throw Error('处理器与内部节点不一致')
 for(const l of grid.links){
  const a=nodes.get(l.from),b=nodes.get(l.to),k=l.port as Port
  if(!a||!b)throw Error('连接节点不存在')
  if(!ports(b.kind).includes(k)||output(a.kind)!==portInfo[k][1])throw Error('端口类型不同，请连接同色的输出和输入')
  if(k==='tap'&&a.kind!=='osc')throw Error('跨组逐分音调制发送需要加法振荡器')
  const list=incoming.get(b.id)!
  if((k==='partial'||k==='tap')&&list.some(w=>w.port===k))throw Error('此端口只允许一个来源')
  if(list.some(w=>w.port===k&&w.from===l.from))throw Error('重复接线')
  if(!Number.isFinite(l.depth)||Math.abs(l.depth)>24000)throw Error('连线深度无效')
  list.push(l)
 }
 const steps:Step[]=[],index=new Map<string,number>(),visiting=new Set<string>()
 let duration=0,oscillators=0,tones=0,cost=0
 function visit(n:Unit):number{
  if(index.has(n.id))return index.get(n.id)!
  if(visiting.has(n.id))throw Error('组内连接形成反馈环，请先断开回路')
  visiting.add(n.id)
  const step:Step={u:n,inputs:{},rows:1}
  if(isOp(n.kind)){
   step.op=g.ops.find(o=>o.id===n.id&&o.kind===n.kind)
   if(!step.op)throw Error('找不到分音处理器')
  }
  for(const l of incoming.get(n.id)!){
   const src=visit(nodes.get(l.from)!)
   ;(step.inputs[l.port as Port]??=[]).push({src,depth:l.depth})
  }
  if(n.kind==='env')duration=Math.max(duration,unitEnv(g,n).r)
  const input=step.inputs.partial?.[0]
  if(n.kind==='source')step.rows=inheritedRows
  else if(input)step.rows=steps[input.src].rows
  if(n.fx?.kind==='chord'){
   const fx=n.fx
   if(!validIntervals(fx.intervals))throw Error('和弦音程应从 0 开始，范围 ±36 半音，最多 8 个不同音程')
   if(input&&n.on){
    step.chordRatios=fx.intervals.map(x=>2**(x/12))
    if(fx.mode==='stack')step.rows*=fx.intervals.length
   }
   if(step.rows>64)throw Error('和弦化串联后每根分音超过 64 层，请减少和弦音或改用并联')
  }
  if(n.unison&&(!Number.isInteger(n.unison.count)||n.unison.count<1||n.unison.count>8))throw Error('Unison 必须为 1 到 8 层')
  if(n.kind==='osc')oscillators+=step.rows*(n.unison?.count??1)
  if(n.kind==='tone')tones+=n.unison?.count??1
  if(['filter','drive','vca','balance','mix'].includes(n.kind))cost+=5
  if(n.on&&n.fx)cost+=n.kind==='phaser'?3:n.kind==='chorus'?16:10
  if(n.kind==='osc'||n.kind==='tone')for(const port of ['fm','pm','am','rm'] as const)if(step.inputs[port])cost+=4
  visiting.delete(n.id);index.set(n.id,steps.length)
  return steps.push(step)-1
 }
 for(const n of nodes.values())if(output(n.kind)==='control')visit(n)
 const control=steps.length
 for(const n of nodes.values())visit(n)
 // A downstream envelope-controlled VCA needs the carrier through release.
 for(let i=steps.length-1;i>=control;i--){
  const s=steps[i]
  if(s.u.kind==='out'||s.toOutput){
   for(const f of s.inputs.audio??[])if(f.depth)steps[f.src].toOutput=true
   const fx=s.u.fx
   s.tail=!!(s.u.on&&fx&&fx.kind!=='phaser'&&fx.kind!=='chord'&&(fx.kind==='eq'?fx.boost||s.inputs.boost:fx.wet||s.inputs.wet))
  }
  if(s.sustain||(s.u.kind==='vca'&&s.u.on&&s.inputs.amp)){
   for(const f of s.inputs.audio??[])steps[f.src].sustain=true
  }
 }
 const bus=steps.findIndex(s=>s.u.kind==='out')
 const tap=steps[bus].inputs.tap?.[0]?.src??steps.findIndex(s=>s.u.kind==='osc')
 const signature=steps.map(s=>s.u.id+':'+s.u.kind+':'+(s.u.unison?.count??1)+':'+s.rows).join(',')+'#'+grid.links.map(l=>l.from+'>'+l.to+'.'+l.port).join(',')
 return {steps,control,bus,tap,primaryEnv:index.get('env')??-1,primaryLfo:index.get('lfo')??-1,
  release:duration,oscillators,tones,cost,signature}
}
export const releaseFor=(g:Group)=>g.grid?Math.max(0,...g.grid.nodes.map(u=>u.kind==='env'?unitEnv(g,u).r:0)):g.env.r
