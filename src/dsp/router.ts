import {Q} from './math'
import type {Matrix,Incoming} from './graph'
import {TAU,clamp} from './model'

/** One scratch matrix per dense route, shared by voices which are rendered sequentially.
 * The wasm kernel takes time in chunks of eight, zero padding unused lanes. */
export class DenseMixer {
 private mem:Float64Array; private src:Float64Array; private dst:Float64Array
 private mul:(n:number,s:number,t:number)=>void
 constructor(readonly n:number,module:WebAssembly.Module,weight:Float64Array){
  const ex=new WebAssembly.Instance(module).exports
  const memory=ex.memory as WebAssembly.Memory
  const size=n*n+n*Q*2
  memory.grow(Math.max(0,Math.ceil(size/8192)-1))
  this.mem=new Float64Array(memory.buffer,0,n*n)
  this.src=new Float64Array(memory.buffer,8*n*n,n*Q)
  this.dst=new Float64Array(memory.buffer,8*(n*n+n*Q),n*Q)
  this.mem.set(weight)
  this.mul=ex.apply as (n:number,s:number,t:number)=>void
 }
 update(w:Float64Array){this.mem.set(w)}
 run(src:Float32Array,lanes:number){
  const n=this.n
  for(let j=0;j<lanes;j++){
   let p=j*Q
   for(let t=j*8;t<n*Q;t+=n*8){
    for(let k=0;k<8;k++)this.src[t+k]=src[p++]
   }
  }
  this.mul(n,this.src.byteOffset,this.dst.byteOffset)
  return this.dst
 }
}

export class AudioRoute {
 scratch=new Float32Array(Q)
 shared=new Float32Array(Q)
 depth=0; ready=false
 process(input:Incoming,src:Float32Array,out:Float32Array,count:number,curve:number,dense?:DenseMixer){
  const m=input.matrix!,r=input.r
  const amount=r.kind==='pm'?r.depth/TAU:r.depth
  const next=amount*curve
  if(!this.ready){this.depth=next;this.ready=true}
  const delta=(next-this.depth)/count
  const cols=src.length/Q,rows=m.rows.length-1
  const {scratch,shared}=this
  if(m.shared){
   shared.fill(0)
   for(let j=0;j<cols;j++)for(let s=0;s<count;s++)shared[s]+=src[j*Q+s]
   const norm=1/Math.sqrt(Math.max(1,cols))
   for(let s=0;s<count;s++)shared[s]*=norm
  }
  const full=dense?.run(src,cols)
  for(let i=0;i<rows;i++){
   const base=i*Q
   if(!full){
    if(m.shared)scratch.set(shared)
    else scratch.fill(0)
    for(let k=m.rows[i];k<m.rows[i+1];k++){
     const h=m.columns[k]*Q,v=m.weights[k]
     for(let s=0;s<count;s++)scratch[s]+=v*src[h+s]
    }
   }
   let d=this.depth
   if(r.kind==='rm'){
    const linked=m.shared||m.rows[i]<m.rows[i+1]
    if(linked)for(let s=0;s<count;s++){
     d+=delta
     const u=full?full[base+s]:scratch[s]
     out[base+s]*=(1-clamp(d))+clamp(d)*u
    }
   }else{
    for(let s=0;s<count;s++){
     d+=delta
     out[base+s]+=d*(full?full[base+s]:scratch[s])
    }
   }
  }
  this.depth=next
 }
}
export function denseKernels(links:Incoming[],module?:WebAssembly.Module){
 return links.map(s=>module&&s.matrix?.dense?new DenseMixer(s.matrix.n,module,s.matrix.dense):undefined)
}
export function weightAt(m:Matrix,row:number,col:number,sources:number){
 let value=m.shared?1/Math.sqrt(sources):0
 for(let k=m.rows[row];k<m.rows[row+1];k++)if(m.columns[k]===col)value+=m.weights[k]
 return value
}
