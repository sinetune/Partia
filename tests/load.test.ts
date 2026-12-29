import assert from 'node:assert/strict'
import {compile} from '../src/dsp/graph'
import {makePatch} from '../src/dsp/model'
import {ParallelMixer} from '../src/platform/parallel'

// Inject deterministic timing into the two real schedulers. A fast machine
// might never cross the old runtime throttle during a browser test.
const sr=48000,frames=128
const left=new Float32Array(frames),right=left.slice()
const p=makePatch('load','sine',1)
p.voices=0
const messages:any[]=[]
const main={postMessage:(m:any)=>{messages.push(m)}} as unknown as MessagePort
let Worklet:any
Object.assign(globalThis,{
 sampleRate:sr,AudioWorkletProcessor:class{port=main},
 registerProcessor:(_:string,ctor:unknown)=>{Worklet=ctor}
})
await import('../src/platform/audio-worklet')
const single=new Worklet({processorOptions:{}})
const command=(data:any)=>single.port.onmessage({data})
const note=(id:number)=>({type:'on',id,note:48+id%12,velocity:.12})
command({type:'set',plan:compile(p,sr)})
command(note(1))
const now=Date.now
try{
 let t=0
 Date.now=()=>t+=5
 for(let i=0;i<320;i++)single.process([],[[left,right]])
}finally{Date.now=now}
assert(messages.at(-1).load>1)
for(let id=2;id<=80;id++)command(note(id))
assert.equal(single.engine.count,80)
assert(!messages.some(m=>m.type!=='meter'))
command({type:'set',plan:compile({...p,voices:7,quality:2},sr)})
command(note(81))
assert.equal(messages.at(-1).type,'busy')
assert.equal(single.engine.count,80)
command({type:'kill'})
assert.equal(single.engine.count,0)
console.log('✓ AudioWorklet at synthetic 188% load admits 80 notes, lowering the limit protects live notes')

class Lane{
 onmessage?:(event:{data:any})=>void
 ids=new Set<number>()
 postMessage(m:any){
  if(m.type==='on')this.ids.add(m.id)
  if(m.type==='kill')this.ids.clear()
  if(m.type==='render')this.onmessage?.({data:{...m,type:'block',ended:[],load:1.23,newest:0,
   meter:{notes:this.ids.size,levels:{},held:this.ids.size,oscillators:this.ids.size}}})
 }
 close(){}
}
for(const threads of [2,4]){
 messages.length=0
 const lanes=Array.from({length:threads},()=>new Lane())
 const mix=new ParallelMixer(lanes as unknown as MessagePort[],main,sr,4)
 mix.command({type:'set',plan:compile(p,sr,false,threads)})
 mix.command(note(1))
 for(let i=0;i<30;i++)mix.process(left,right)
 assert.equal(messages.at(-1).load,1.23)
 for(let id=2;id<=85;id++)mix.command(note(id))
 for(let i=0;i<50;i++)mix.process(left,right)
 const last=messages.at(-1)
 assert.equal(last.meter.notes,85);assert.equal(last.capacity,0)
 assert(!messages.some(m=>m.type!=='meter'))
 mix.command({type:'set',plan:compile({...p,voices:5},sr,false,threads)})
 mix.command(note(86))
 assert.equal(messages.at(-1).type,'busy')
 assert.equal(lanes.reduce((n,l)=>n+l.ids.size,0),85)
 mix.command({type:'kill'})
 for(let i=0;i<24;i++)mix.process(left,right)
 assert.equal(messages.at(-1).meter.notes,0)
 assert(lanes.every(l=>!l.ids.size))
 console.log('✓',threads,'workers at synthetic 123% load, still accepts 85 notes and honors manual limit')
}
