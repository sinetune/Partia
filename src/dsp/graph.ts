import {includes,isAR,MAX_HARMONICS,validVoices,type Group,type Route,type Patch} from './model'
import {compileGrid,isPartialFX,type Program} from './grid'
import {lineFrames} from './effects'
import {defaultUnison,prepareUnison} from './unison'
import {prepareWave} from './wave-build'
import {prepareCycles} from './cycles'
export interface Matrix {
 rows:Int32Array; columns:Int32Array; weights:Float64Array; shared:boolean; dense?:Float64Array
 n:number; edges:number; cost:number
}
export interface Incoming {controlIndex?:number;r:Route; src:number; sourceLfo:Group["lfo"]; matrix?:Matrix}
export interface Layer {
 program:Program;g:Group; ranks:number[]; inherited?:number[]; slots:number[]; ids:number[]; source:number
 sends:Incoming[]; mods:Incoming[]; audio:Incoming[]
 inputs:boolean; tapped:boolean; modOnly:boolean
}
export interface Plan {
 patch:Patch; layers:Layer[]; size:number; steps:number; edges:number; estimate:number; budget:number
 voices:number; bytesPerVoice:number; signature:string; routes:Record<string,{cost:number;edges:number;path:string}>
 release:number;hasTail:boolean
}
export function selected(p:Patch,g:Group){
 const src=g.source?p.groups.find(x=>x.id===g.source):undefined
 return p.partials.filter(q=>includes(g,q.id)&&(!src||includes(src,q.id))).map(q=>q.id)
}
/** Evaluate one row/column of the patch matrix. Source and target addresses
 * remain attached to the ID, never to the current oscillator pitch. */
export function basicWeight(r:Route,ids:number[],dst:number,j:number,i:number,lookup?:Map<number,number>){
 const n=ids.length
 if(!n)return 0
 switch(r.mode){
  case 'mix':return 1/Math.sqrt(n)
  case 'draw':return 0
  case 'broadcast':return +(ids[j]===r.single)
  case 'offset':case 'pair':{
   const delta=r.mode==='offset'?r.offset:0
   if(r.basis==='id'){
    if(dst>MAX_HARMONICS&&delta)return 0
    const id=dst+delta
    if(r.wrap&&delta){
     const at=lookup?.get(dst)??ids.indexOf(dst)
     if(at>=0)return +((((at+delta)%n+n)%n)===j)
    }
    return +(ids[j]===id)
   }
   const k=i+delta
   return +((r.wrap?((k%n)+n)%n:k)===j)
  }
  case 'near':{
   const num=Math.min(r.width,n),k=r.basis==='slot'?i:lookup?.get(dst)??ids.indexOf(dst)
   if(k<0)return 0
   const d=j-(k-Math.floor((num-1)/2)),q=r.wrap?(d%n+n)%n:d
   return q>=0&&q<num?1/Math.sqrt(num):0
  }
 }
}
export function matrixFor(r:Route,ids:number[],to:number[],enableSIMD=true):Matrix{
 const shared=r.mode==='mix',cols:number[]=[],weights:number[]=[],rows=new Int32Array(to.length+1)
 let edges=shared?ids.length*to.length:0
 const lookup=new Map(ids.map((id,i)=>[id,i]))
 const targets=new Map(to.map((id,i)=>[id,i]))
 const overrides=new Map<number,Map<number,number>>()
 for(const [key,val] of Object.entries(r.edits)){
  const [d,s]=key.split('_').map(Number),i=targets.get(d),j=lookup.get(s)
  if(i===undefined||j===undefined)continue
  if(!overrides.has(i))overrides.set(i,new Map())
  overrides.get(i)!.set(j,val)
 }
 let bus=shared
 const k=1/Math.sqrt(Math.max(1,ids.length))
 function add(j:number,w:number){if(w!==0){cols.push(j);weights.push(w)}}
 for(let i=0;i<to.length;i++){
  const map=overrides.get(i)
  if(shared){
   if(map)for(const [j,v] of map){add(j,v-k);if(v===0)edges--}
  }else{
   if(r.mode==='broadcast'||r.mode==='pair'||r.mode==='offset'){
    let j=r.mode==='broadcast'?lookup.get(r.single):r.basis==='slot'?i:lookup.get(to[i])
    if(r.mode==='offset'){
     if(r.basis==='id'&&(!r.wrap||j===undefined||to[i]>MAX_HARMONICS))j=to[i]>MAX_HARMONICS&&r.offset?undefined:lookup.get(to[i]+r.offset)
     else if(j!==undefined)j+=r.offset
    }
    if(r.wrap&&j!==undefined&&ids.length)j=(j%ids.length+ids.length)%ids.length
    if(j!==undefined&&j>=0&&j<ids.length&&!map?.has(j))add(j,1)
   }else if(r.mode==='near'){
    for(let j=0;j<ids.length;j++)if(!map?.has(j))add(j,basicWeight(r,ids,to[i],j,i,lookup))
   }
   if(map)for(const [j,v] of map)add(j,v)
   edges=cols.length
  }
  rows[i+1]=cols.length
 }
 if(shared&&edges<ids.length+to.length+cols.length){
  bus=false;cols.length=weights.length=0
  for(let i=0;i<to.length;i++){
   const map=overrides.get(i)
   for(let j=0;j<ids.length;j++)add(j,map?.get(j)??k)
   rows[i+1]=cols.length
  }
 }
 const side=(Math.max(to.length,ids.length)+1)&~1
 let dense:Float64Array|undefined
 if(!bus&&enableSIMD&&side>=16&&cols.length>side*side*.22){
  dense=new Float64Array(side*side)
  for(let i=0;i<to.length;i++)for(let j=rows[i];j<rows[i+1];j++)dense[i*side+cols[j]]=weights[j]
 }
 return {shared:bus,rows,columns:Int32Array.from(cols),weights:Float64Array.from(weights),
 dense,n:side,edges,cost:cols.length+(bus?ids.length+to.length:0)}
}
export function ordered(p:Patch):Group[]{
 const groups=new Map(p.groups.map(g=>[g.id,g]))
 const out:Group[]=[],marked=new Set<string>(),stack=new Set<string>()
 function visit(id:string){
  if(marked.has(id))return
  const g=groups.get(id)
  if(!g)throw Error('来源分音组不存在')
  if(stack.has(id))throw Error('这条连接会形成反馈环。请先断开反向连接。')
  stack.add(id)
  if(g.source)visit(g.source)
  for(const r of p.routes)if(r.on&&r.to===id&&(r.kind!=='control'||r.controls==='follower'))visit(r.from)
  stack.delete(id);marked.add(id);out.push(g)
 }
 for(const g of groups.values())visit(g.id)
 return out
}
export function compile(p:Patch,rate:number,enableSIMD=true,threads=1):Plan{
 if(!validVoices(p.voices))throw Error('复音数须为正整数或不限')
 const order=ordered(p),layers:Layer[]=[],index=new Map(order.map((g,i)=>[g.id,i]))
 let size=0,steps=0,edges=0,extra=0
 const routes:Plan['routes']={}
 for(const g of order){
  const source=index.get(g.source)??-1
  const slots:number[]=[],ids:number[]=[]
  const inSet=source>=0?new Set(layers[source].ids):null
  for(let i=0;i<p.partials.length;i++){
   const id=p.partials[i].id
   if(includes(g,id)&&(!inSet||inSet.has(id))){slots.push(i);ids.push(id)}
  }
  // Keep the source order when a selection is split across independently sounding layers.
  const ranks=ids.map((id,j)=>{
   const k=g.rankIds?.indexOf(id)??-1
   return k<0?j:k
  })
  const upstream=source>=0?layers[source].program:undefined
  const program=compileGrid(g,upstream?.steps[upstream.bus].rows??1)
  const layer:Layer={program,g,ids,ranks,slots,source,sends:[],mods:[],audio:[],inputs:false,tapped:false,modOnly:false}
  if(source>=0)layer.inherited=ids.map(id=>layers[source].ids.indexOf(id))
  if(g.active){
   size+=ids.length*program.oscillators+program.tones
   extra+=program.cost+Math.max(0,program.steps.length-7)*.48
   extra+=8+ids.length*g.ops.length*.04
  }
  for(const r of p.routes){
   if(r.to!==g.id||!r.on)continue
   const src=index.get(r.from)??-1
   if(src<0)throw Error('路由来源不存在')
   const input:Incoming={r,src,sourceLfo:order[src].lfo}
   if(isAR(r.kind)){
    const from=layers[src]
    const mat=matrixFor(r,from.ids,ids,enableSIMD)
    input.matrix=mat
    from.tapped=true;layer.inputs=true
    layer.sends.push(input)
    const n=mat.dense?mat.n**2:mat.cost
    edges+=mat.edges;steps+=mat.cost
    extra+=mat.dense?n*.026+mat.n*.45:mat.cost*.285+ids.length*.2
    routes[r.id]={cost:mat.cost,edges:mat.edges,path:mat.dense?'SIMD':mat.shared?'共享 + 差值':'稀疏'}
   }else if(r.kind==='audio')layer.audio.push(input)
   else layer.mods.push(input)
  }
  layers.push(layer)
 }
 for(const layer of layers)for(const input of layer.mods){
  const {r,src}=input
  if(r.controls!=='lfo'&&r.controls!=='env')continue
  const program=layers[src].program
  const at=program.steps.findIndex(s=>s.u.id===(r.controlUnit||r.controls)&&s.u.kind===r.controls)
  input.controlIndex=at>=0&&layers[src].g.active&&program.steps[at].u.on?at:-1
  if(at>=0&&r.controls==='lfo')input.sourceLfo=program.steps[at].u.lfo??layers[src].g.lfo
 }
 // Estimated microseconds / 128 frames. Includes headroom over the isolated benchmark.
 const factor=p.quality
 // A plain bank uses the recurrence kernel. Per-sample modulation and taps
 // still need the general kernel. Treat nonlinear/animated modulation conservatively.
 let cost=0,bytes=0
 for(const l of layers){
  const n=l.ids.length
  bytes+=n*(24*l.program.steps[l.program.bus].rows+(l.tapped?1024:0)+(l.inputs?2048:0))
  for(const step of l.program.steps){
   const k=step.u.kind
   if((k==='chorus'||k==='delay')&&step.u.on)bytes+=lineFrames(k,rate*factor)*8
   if(k==='osc'||k==='tone'){
    step.stack=prepareUnison(step.u.unison??defaultUnison,k==='tone'?[1]:l.ids)
    const lanes=(k==='tone'?1:n*step.rows)*(step.u.unison?.count??1)
    const m=step.inputs
    if(k==='osc'&&step.u.cycle)step.cycles=prepareCycles(p,l,step)
    if(k==='tone'&&step.u.wave)step.waveBank=prepareWave(step.u.wave,!!m.frame,!!m.spectrum,!!m.warp)
    const complex=l.tapped||l.inputs||m.fm||m.pm||m.am||m.rm
    if(l.g.active)cost+=lanes*(complex?1.9:1.04)
    bytes+=lanes*48
   }else if(k==='source'||step.op||isPartialFX(k)){
    bytes+=n*40*step.rows
    if(isPartialFX(k)&&l.g.active&&step.u.on)cost+=n*step.rows*(k==='phaser'?.12:.06)
   }
   bytes+=2048
  }
 }
 const estimate=14+(cost+extra)*factor+(factor>1?55*factor:0)
 const budget=128e6/rate*(threads>1?threads*.82:1)
 // Budget and memory describe the patch. Only the player's setting controls admission.
 const signature=JSON.stringify([p.quality,layers.map(x=>[x.g.id,x.program.signature,x.ids,x.source,x.tapped,x.inputs,
  x.sends.map(s=>[s.r.id,s.src,s.r.kind,s.r.mode,s.r.unit,!!s.matrix?.dense]),
  x.audio.map(s=>[s.r.id,s.src])])])
 const release=Math.max(...layers.map(l=>l.program.release))
 const hasTail=layers.some(l=>l.g.active&&l.program.steps.some(s=>s.tail))
 return {patch:p,layers,size,steps,edges,estimate,budget,voices:p.voices,bytesPerVoice:bytes,release,hasTail,signature,routes}
}
