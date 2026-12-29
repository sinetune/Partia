import type {Meter} from '../dsp/engine'
import type {Plan} from '../dsp/graph'
import {softLimit} from '../dsp/math'

// Bounded look-ahead. Transfer ownership of each buffer instead of copying PCM.
// A render callback never waits on a worker or on the main thread.
const size=384
type Result={seq:number;epoch:number;data:Float32Array;meter:Meter;ended:number[];newest:number;load:number;scope?:any}
const blank=():Meter=>({notes:0,peakL:0,peakR:0,position:0,levels:{},oscillators:0,hot:false,note:-1,held:0,amount:0})
export class ParallelMixer {
 private owners=new Map<number,number>()
 private counts:number[]
 private idle:Float32Array[][]=[]
 private queue:{parts:Result[];ready:number}[]=[]
 private next=0;private read=0;private cursor=0;private epoch=0
 private started=false;private late=false;private lastL=0;private lastR=0;private lateBlocks=0
 private meter=blank();private scope?:any
 private peakL=0;private peakR=0;private elapsed=0
 private load=0;private underruns=0
 private plan?:Plan
 constructor(private ports:MessagePort[],private main:MessagePort,private sr:number,private depth:number){
  this.counts=ports.map(()=>0)
  this.queue=Array.from({length:depth},()=>({parts:[],ready:0}))
  ports.forEach((p,i)=>{
   this.idle.push(Array.from({length:depth},()=>new Float32Array(size*2)))
   p.onmessage=({data:m})=>{
    if(m.type==='block')this.receive(i,m)
    else{if(m.type==='busy')this.remove(m.id);this.main.postMessage(m)}
   }
  })
 }
 dispose(){for(const port of this.ports)port.close()}
 private remove(id:number){
  const i=this.owners.get(id)
  if(i!==undefined){this.counts[i]--;this.owners.delete(id)}
 }
 private send(m:any){for(const p of this.ports)p.postMessage(m)}
 command(m:any){
  if(m.type==='set'){
   this.plan=m.plan
   this.send(m)
  }else if(m.type==='on'){
   if(!this.plan||(this.plan.voices>0&&this.owners.size>=this.plan.voices)){
    this.main.postMessage({type:'busy',id:m.id});return
   }
   const i=this.counts.indexOf(Math.min(...this.counts))
   this.owners.set(m.id,i);this.counts[i]++;this.ports[i].postMessage(m)
  }else if(m.type==='off'){
   const i=this.owners.get(m.id)
   if(i!==undefined)this.ports[i].postMessage(m)
  }else if(m.type==='kill'){
   this.send(m)
   this.owners.clear();this.counts.fill(0);this.epoch++
   this.next=this.read=this.cursor=this.peakL=this.peakR=this.load=0
   this.started=this.late=false;this.lastL=this.lastR=0;this.meter=blank();this.scope=undefined
   this.lateBlocks=0
   for(const slot of this.queue){
    for(let i=0;i<this.ports.length;i++)if(slot.parts[i])this.idle[i].push(slot.parts[i].data)
    slot.ready=0;slot.parts=[]
   }
  }else this.send(m)
 }
 private receive(i:number,m:Result){
  if(m.epoch!==this.epoch){if(this.idle[i].length<this.depth)this.idle[i].push(m.data);return}
  for(const id of m.ended)this.remove(id)
  const slot=this.queue[m.seq%this.depth]
  slot.parts[i]=m;slot.ready++
 }
 private fill(){
  while(this.owners.size&&this.next-this.read<this.depth){
   const seq=this.next++
   for(let i=0;i<this.ports.length;i++){
    const data=this.idle[i].pop()??new Float32Array(size*2)
    this.ports[i].postMessage({type:'render',data,seq,epoch:this.epoch,scope:seq%4===0},[data.buffer])
   }
  }
 }
 private finish(parts:Result[]){
  const m=blank()
  let newest=-1,load=0
  for(let i=0;i<parts.length;i++){
   const r=parts[i],other=r.meter
   load=Math.max(load,r.load)
   this.idle[i].push(r.data)
   m.notes+=other.notes;m.oscillators+=other.oscillators;m.held+=other.held
   for(const id in other.levels)m.levels[id]=Math.max(m.levels[id]??0,other.levels[id])
   if(r.newest>newest){
    newest=r.newest;m.note=other.note;m.position=other.position;m.amount=other.amount;m.randomTrace=other.randomTrace
    if(r.scope)this.scope=r.scope
   }
  }
  if(!m.notes)this.scope=undefined
  this.meter=m;this.load=m.notes?load:0
 }
 process(L:Float32Array,R:Float32Array){
  this.fill()
  let off=0
  while(off<L.length&&this.read<this.next){
   const slot=this.queue[this.read%this.depth]
   if(!this.started){
    if(this.queue.some(s=>s.ready<this.ports.length)){
     if(++this.lateBlocks===Math.ceil(this.sr/128))this.main.postMessage({type:'warning',message:'并行渲染启动缓慢，可按 Esc 全停后调低复音'})
     break
    }
    this.started=true
   }
   if(slot.ready!==this.ports.length){
    if(!this.late){
     this.underruns++;this.late=true
     const n=Math.min(64,L.length-off)
     for(let j=0;j<n;j++){L[off+j]=this.lastL*(1-(j+1)/n);R[off+j]=this.lastR*(1-(j+1)/n)}
    }
    if(++this.lateBlocks===Math.ceil(this.sr/128))this.main.postMessage({type:'warning',message:'并行渲染欠载，请调低复音或增大缓冲'})
    break
   }
   const recovering=this.late
   this.late=false;this.lateBlocks=0
   const n=Math.min(L.length-off,size-this.cursor)
   for(let j=0;j<n;j++){
    let l=0,r=0
    for(let i=0;i<this.ports.length;i++){
     const data=slot.parts[i].data
     l+=data[this.cursor+j];r+=data[size+this.cursor+j]
    }
    const fade=recovering?Math.min(1,(j+1)/64):1
    this.lastL=L[off+j]=softLimit(l)*fade;this.lastR=R[off+j]=softLimit(r)*fade
    this.peakL=Math.max(this.peakL,Math.abs(L[off+j]))
    this.peakR=Math.max(this.peakR,Math.abs(R[off+j]))
   }
   off+=n;this.cursor+=n
   if(this.cursor===size){
    this.finish(slot.parts)
    slot.ready=0;slot.parts=[]
    this.cursor=0;this.read++;this.fill()
    if(this.read===this.next)this.started=false
   }
  }
  this.elapsed+=L.length
  if(this.elapsed>=this.sr/24){
   const meter=this.meter
   meter.peakL=this.peakL;meter.peakR=this.peakR;meter.hot=Math.max(this.peakL,this.peakR)>.86
   this.main.postMessage({type:'meter',meter,...this.scope,load:this.load,capacity:this.plan?.voices??0,underruns:this.underruns,lanes:this.counts})
   this.peakL=this.peakR=this.elapsed=0
  }
 }
}
