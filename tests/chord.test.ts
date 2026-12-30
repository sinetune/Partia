import assert from 'node:assert/strict'
import {makePatch,group,route,hz} from '../src/dsp/model'
import {ensureGrid,addUnit,connectGrid} from '../src/dsp/grid'
import {compile} from '../src/dsp/graph'
import {Engine} from '../src/dsp/engine'
import {renderOffline} from '../src/dsp/offline'
import {pack,unpack,validate} from '../src/dsp/file'
import {minorPentatonic,snapFrequency,type Chord} from '../src/dsp/chord'
import {program} from '../src/dsp/plugin-wire'

const sr=48000,L=new Float32Array(128),R=L.slice(),clip={name:'chord',pcm:new Float32Array(128),rate:sr}
const near=(x:number,y:number,eps=1e-7)=>assert(Math.abs(x-y)<eps,x+' != '+y)
const p=makePatch('Chord','sine',1),g=p.groups[0],d=ensureGrid(g)
const render=()=>renderOffline(p,null,sr,69,.28,false)
const plain=render()
const node=addUnit(g,'chord',0,0),fx=node.fx as Chord
connectGrid(d,'source',node.id,'partial')
connectGrid(d,node.id,'osc','partial')
const start=(note=69)=>{
 const e=new Engine(compile(validate(p),sr),null,sr)
 e.noteOn(1,note);e.render(L,R)
 return e
}
function cell(e:Engine,id:string,i=0){
 const index=e.plan.layers[i].program.steps.findIndex(s=>s.u.id===id)
 return e.current.voices[0].states[i].cells[index]
}
const e=start(),ch=cell(e,node.id)
assert.equal(e.plan.size,3)
assert.equal(e.meter().notes,1)
assert.equal(e.meter().oscillators,3)
assert.equal(ch.freq.length,3)
for(const [i,n] of [0,4,7].entries()){
 near(ch.freq[i],440*2**(n/12))
 near(ch.amp[i],1/Math.sqrt(3))
}
const sound=render()
function magnitude(f:number){
 let a=0,b=0
 for(let i=2400;i<sound.L.length-650;i++){
  const angle=2*Math.PI*i*f/sr
  a+=sound.L[i]*Math.sin(angle);b+=sound.L[i]*Math.cos(angle)
 }
 return Math.hypot(a,b)
}
for(const n of [0,4,7])assert(magnitude(440*2**(n/12))>10*magnitude(440*2**(3/12)))
fx.wet=0;assert.deepEqual(render(),plain)
node.on=false;fx.wet=1;assert.deepEqual(render(),plain)
node.on=true
fx.intervals=[0,-12,3,7]
e.update(compile(p,sr),null);e.render(L,R)
assert.equal(e.count,1);assert.equal(e.plan.size,4)
near(cell(e,node.id).freq[1],220)
// The oscillator retains its short pitch ramp after a held-note edit.
assert(cell(e,'osc').freq[1]>220&&cell(e,'osc').freq[1]<554.37)
for(let i=0;i<9;i++)e.render(L,R)
near(cell(e,'osc').freq[1],220)
assert(L.every(Number.isFinite))
console.log('PASS three PCM peaks from one note, bypass, zero wet, negative intervals and live resizing')

fx.mode='snap';fx.intervals=[0,4,7]
// The default C major pentatonic scale stays fixed across keys and octaves.
assert.deepEqual(fx.scale,[0,2,4,7,9])
for(const [note,target] of [[64,64],[65,64],[71,72],[77,76]]){
 near(cell(start(note),node.id).freq[0],hz(target))
}
fx.scale=[...minorPentatonic]
near(cell(start(64),node.id).freq[0],hz(63))
near(cell(start(71),node.id).freq[0],hz(70))
fx.tonic=9;fx.scale=[0,4,7]
near(cell(start(64),node.id).freq[0],hz(64))
assert.deepEqual(unpack(pack(p,clip)).patch,p)
for(const offset of [-12,0,12]){
 const input=440*2**((offset+3)/12)
 near(snapFrequency(input,440,fx.intervals,1),440*2**((offset+4)/12))
 near(snapFrequency(input,440,fx.intervals,.5),440*2**((offset+3.5)/12))
}
near(snapFrequency(440*2**(2/12),440,fx.intervals,1),440)
near(snapFrequency(440*2**(11/12),440,fx.intervals,1),880)
const shift=addUnit(g,'shift',0,0)
g.ops.find(o=>o.id===shift.id)!.value=70
connectGrid(d,'source',shift.id,'partial');connectGrid(d,shift.id,node.id,'partial')
const control=addUnit(g,'constant',0,0)
connectGrid(d,control.id,node.id,'wet').depth=-.5
const snap=start()
assert.equal(snap.plan.size,1)
near(cell(snap,node.id).freq[0],Math.sqrt(510*440*2**(4/12)))
console.log('PASS pitch-class snapping, logarithmic strength, lower tie, operator order and signed CV')

fx.mode='stack';control.value=0
connectGrid(d,'source',node.id,'partial')
p.partials.push({id:513,ratio:1.3,amp:.25,phase:37})
const low=addUnit(g,'low',0,0)
g.ops.find(o=>o.id===low.id)!.value=600
connectGrid(d,node.id,low.id,'partial');connectGrid(d,low.id,'osc','partial')
connectGrid(d,node.id,'out','partial')
d.nodes.find(n=>n.kind==='osc')!.unison={count:2,width:.5,phase:.63,detune:9,mode:'blurred'}
const next=group('Inherited',1,1,2)
next.source=g.id;next.ids=[513];next.filter='custom'
p.groups.push(next)
const pm=route(g.id,next.id,'pm')
pm.unit=true
p.routes.push(pm)
const multi=start(),f=cell(multi,low.id)
assert.equal(multi.plan.size,15)
assert(f.amp[0]>0&&f.amp[1]>0&&f.amp[2]>0)
assert.equal(f.amp[3],0);assert.equal(f.amp[4],0)
const inherited=cell(multi,'source',1)
assert.equal(inherited.bins,3)
for(const [k,n] of fx.intervals.entries()){
 near(inherited.freq[k],440*1.3*2**(n/12))
 near(inherited.phase[k],37/360)
}
assert(multi.current.voices[0].states[0].unit.every(Number.isFinite))
assert(multi.current.voices[0].states[0].unit.some(x=>Math.abs(x)>.01))
near(inherited.weights[0]+inherited.weights[1]+inherited.weights[2],1)
assert(L.every(Number.isFinite)&&R.every(Number.isFinite))
const file=pack(p,clip)
assert.equal(file[3],57);assert.deepEqual(unpack(file).patch,p)
assert.equal(program(p,-1).layers[1].steps.find(s=>s.u.kind==='osc')!.rows,3)
const saved=render()
assert.deepEqual(renderOffline(unpack(file).patch,null,sr,69,.28,false),saved)
// A second chord stacks only on the connected branch, without changing
// the inherited group. Oversized serial expansion must fail before allocation.
const chord2=addUnit(g,'chord',0,0)
connectGrid(d,low.id,chord2.id,'partial')
connectGrid(d,chord2.id,'osc','partial')
const serial=start()
assert.equal(cell(serial,'osc').bins,18)
assert.equal(cell(serial,'source',1).bins,3)
const chord3=addUnit(g,'chord',0,0)
chord3.fx={kind:'chord',mode:'stack',intervals:[0,1,2,3,4,5,6,7],wet:1}
connectGrid(d,chord2.id,chord3.id,'partial')
assert.throws(()=>validate(p),/64 层/)
chord3.on=false
fx.intervals=[0,4,4]
assert.throws(()=>validate(p),/和弦/)
console.log('PASS F1 inheritance, downstream filtering per chord tone, unison, PM, PTA9 and exact PCM reload')
