import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import wabt from 'wabt'
import {preset} from '../src/dsp/presets'
import {makePatch} from '../src/dsp/model'
import {ensureGrid,unit,connectGrid} from '../src/dsp/grid'
import {compile} from '../src/dsp/graph'
import {Engine} from '../src/dsp/engine'
import {renderOffline} from '../src/dsp/offline'
import {pack,unpack,validate} from '../src/dsp/file'
import {prepareUnison,unisonModes,type Unison} from '../src/dsp/unison'

const sr=48000,clip={name:'test',pcm:new Float32Array(128),rate:sr}
const wide=preset(13),osc=wide.groups[0].grid!.nodes.find(n=>n.kind==='osc')!
const render=()=>renderOffline(wide,null,sr,45,.47,true)
const hash=({L,R}:ReturnType<typeof render>)=>createHash('sha256').update(L).update(R).digest('hex')
const old=JSON.parse(readFileSync(new URL('./fixtures/legacy-07.json',import.meta.url),'utf8'))[13]
const original=hash(render())
assert.equal(original,old.sha256,'Classic must still null against legacy Wide Saw')
const legacy=pack(wide,clip)
assert.equal(legacy[3],54)
assert.deepEqual(unpack(legacy).patch,wide)
const hashes=new Set<string>()
for(const mode of unisonModes){
 osc.unison!.mode=mode
 const digest=hash(render())
 if(mode==='classic')assert.equal(digest,original)
 hashes.add(digest)
}
assert.equal(hashes.size,5)
osc.unison!.mode='random'
const seeded=hash(render())
assert.equal(hash(render()),seeded)
osc.unison!.seed=321
assert.notEqual(hash(render()),seeded)
const u:Unison={count:3,mode:'blurred',detune:10,width:.6,phase:.83,seed:65535,
 voices:[{pan:-1,cents:12.5,phase:45,gain:-3},{},{hz:7.25,pan:1}]}
osc.unison=u
const a=prepareUnison(u,[1,5,513]),b=prepareUnison(u,[513,5])
assert.equal(a.lanes[0].ratio,2**(12.5/1200))
assert.equal(a.lanes[0].angle,.125)
assert.equal(a.lanes[0].phase,null)
assert.equal(a.lanes[0].right,0)
assert.equal(a.lanes[1].ratios![2],b.lanes[1].ratios![0])
assert.notEqual(a.lanes[1].ratios![0],a.lanes[1].ratios![1])
const next=pack(wide,clip)
assert.equal(next[3],56)
assert.deepEqual(unpack(next).patch,wide)
next[3]=55
assert.throws(()=>unpack(next),/PTA8/)
osc.unison={...u,voices:[{gain:42}]}
assert.throws(()=>validate(wide),/齐奏/)
osc.unison={...u,voices:Array(9).fill({})}
assert.throws(()=>validate(wide),/齐奏/)
console.log('PASS Classic matches old PCM, five distinct modes, seeded recall, per-ID blur, PTA6/8 and validation')

const p=makePatch('test','saw',4),g=p.groups[0],d=ensureGrid(g),o=d.nodes.find(n=>n.kind==='osc')!
o.unison={...u,mode:'hz',hz:3}
const engine=new Engine(compile(p,sr),null,sr)
const left=new Float32Array(125),right=left.slice()
function checkPitch(key:number,root:number){
 engine.panic()
 assert(engine.noteOn(12,key))
 engine.render(left,right)
 const state=engine.current.voices[0].states[0]
 assert.deepEqual([...state.cells[engine.plan.layers[0].program.tap].freq],
  [-3,0,7.25].flatMap(delta=>[1,2,3,4].map(i=>root*i+delta)))
 assert(left.every(Number.isFinite)&&right.every(Number.isFinite))
}
checkPitch(69,440);checkPitch(81,880)
o.unison={...u,mode:'uniform'}
assert(engine.update(compile(p,sr),null))
engine.render(left,right)
assert.equal(engine.count,1)
assert.equal(engine.meter().oscillators,12)
const tone=makePatch('sine','sine',1)
const sine=unit('tone'),out=unit('out')
tone.groups[0].grid={nodes:[sine,out],links:[]}
connectGrid(tone.groups[0].grid,sine.id,out.id,'audio')
sine.unison={count:2,mode:'hz',hz:5,width:1,phase:0,detune:0,voices:[{gain:-96},{phase:90}]}
const {L,R}=renderOffline(tone,null,sr,69,.15,false)
assert(L.every(x=>x===0))
assert(R[1]>0&&R.some(x=>x>.01))
let from=0,to=0,num=0
// Avoid counting the offline renderer's fade to exact zero as a crossing.
for(let i=300;i<R.length-.012*sr;i++)if(R[i-1]<0&&R[i]>=0){
 const t=i-1-R[i-1]/(R[i]-R[i-1])
 if(!num)from=t
 to=t;num++
}
const frequency=(num-1)*sr/(to-from)
assert(Math.abs(frequency-445)<.03,String(frequency))
console.log('PASS fixed Hz offsets through octaves, live update, odd blocks, pan, gain and sine output',frequency,'Hz')

const wat=(await wabt()).parseWat('matrix.wat',readFileSync('src/dsp/matrix.wat','utf8'),{simd:true})
wat.validate()
const wasm=new WebAssembly.Module(new Uint8Array(wat.toBinary({}).buffer))
osc.unison=u
const plan=compile(wide,sr)
const scalar=new Engine(plan,null,sr),fast=new Engine(plan,null,sr,wasm)
for(const e of [scalar,fast]){e.noteOn(1,45);e.noteOn(2,62)}
let diff=0
for(const n of [128,128,20,125,64,128,128,128,128,128]){
 if(n===20)scalar.bend=fast.bend=.4
 const l=new Float32Array(n),r=l.slice(),x=l.slice(),y=l.slice()
 scalar.render(l,r);fast.render(x,y)
 for(let i=0;i<n;i++)diff=Math.max(diff,Math.abs(x[i]-l[i]),Math.abs(y[i]-r[i]))
}
assert(diff<1e-6)
console.log('PASS WASM SIMD vs scalar including mixed pitch smoothing and uneven blocks, max error',diff)
