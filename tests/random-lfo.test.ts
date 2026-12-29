import assert from 'node:assert/strict'
import {makePatch,route,group} from '../src/dsp/model'
import {addUnit,connectGrid,ensureGrid} from '../src/dsp/grid'
import {compile} from '../src/dsp/graph'
import {Engine} from '../src/dsp/engine'
import {noise} from '../src/dsp/random'
import {renderOffline} from '../src/dsp/offline'
import {lfoVal} from '../src/dsp/math'
import {readVisual} from '../src/platform/visual'
import {pack,unpack,validate} from '../src/dsp/file'

const sr=48000,L=new Float32Array(128),R=L.slice(),session=8172
const p=makePatch('Random LFO','saw',4),g=p.groups[0]
g.lfo={...g.lfo,shape:'random',rate:10,active:true,target:'gain',depth:9}
const d=ensureGrid(g),second=addUnit(g,'lfo',0,0)
second.lfo={...g.lfo}
connectGrid(d,'lfo','source','pan').depth=.5
const h=group('Receiver',1,4,1)
p.groups.push(h)
const send=route(g.id,h.id,'control')
send.target='pan';send.depth=.8
p.routes.push(send)
const engine=()=>new Engine(compile(p,sr),null,sr,undefined,false,session)
const e=engine()
const tick=(a:Engine,n=1)=>{for(let k=0;k<n;k++)a.render(L,R)}
const at=(a:Engine,i=0)=>a.current.voices[i].states[0].cells[a.plan.layers[0].program.primaryLfo]
const index=(a:Engine,id:string)=>a.plan.layers[0].program.steps.findIndex(s=>s.u.id===id)
e.noteOn(1,60);tick(e)
const cell=at(e),v=cell.cv
assert(v>=-1&&v<=1)
assert.notEqual(v,e.current.voices[0].states[0].cells[index(e,second.id)].cv)
const source=e.current.voices[0].states[0].cells[index(e,'source')]
assert(source.gain.every(x=>x===v*9)&&source.panL.every(x=>x===v*.5))
assert.equal(e.current.voices[0].states[1].cells[e.plan.layers[1].program.control].panL[0],v*.8)
tick(e,34);assert.equal(cell.cv,v)
tick(e,4);assert.notEqual(cell.cv,v)
const before=cell.cv
// Changing the graph while observing the held note must not redraw its value.
const edit=structuredClone(p)
addUnit(edit.groups[0],'constant',0,0)
e.update(compile(edit,sr),null);tick(e)
assert.equal(at(e).cv,before)
assert.equal(e.meter().randomTrace![g.id+':lfo'][0],at(e).lfoSeed)
e.panic();e.noteOn(1,60);tick(e)
assert.notEqual(at(e).cv,v)
e.noteOn(2,60);tick(e)
assert.notEqual(at(e).cv,at(e,1).cv)
e.panic();e.noteOn(13,48);e.noteOn(14,60);tick(e)
const trace=e.meter().randomTrace![g.id+':lfo']
const probe=readVisual(e,g.id,'lfo',new Float32Array(6144),new Float32Array(256)).view!
assert.equal(probe[0],Math.fround(noise(trace[0],trace[1])))
assert.equal(e.meter().note,60)
console.log('PASS hold, rate, independent nodes and retriggers, graph migration and shared modulation')

const once=structuredClone(p)
once.groups[0].lfo.once=true
const gate=addUnit(once.groups[0],'constant',0,0)
gate.value=0
connectGrid(once.groups[0].grid!,gate.id,'lfo','trigger')
const b=new Engine(compile(once,sr),null,sr,undefined,false,session)
b.noteOn(1,69);tick(b)
const held=at(b).cv
tick(b,85);assert.equal(at(b).cv,held)
const newGate=structuredClone(once)
newGate.groups[0].grid!.nodes.find(n=>n.id===gate.id)!.value=1
b.update(compile(newGate,sr),null);tick(b)
assert.notEqual(at(b).cv,held)
const retrigger=at(b).cv
tick(b,41);assert.equal(at(b).cv,retrigger)
console.log('PASS single shot holds one sample, rising gate draws once')

g.lfo.retrigger=false;g.lfo.step=180
p.master={...p.master,shape:'random',active:true,rate:1,depth:.2}
const x=engine(),y=engine()
x.noteOn(12,45);tick(x,10);tick(y,10)
y.noteOn(18,57);tick(x);tick(y)
assert.equal(at(x).cv,at(y).cv)
assert.equal(x.meter().amount,y.meter().amount)
const src=x.current.voices[0].states[0].cells[index(x,'source')]
assert.equal(src.gain[1],9*noise(at(x).lfoSeed,-1))
assert.equal(src.gain[2],9*lfoVal(g.lfo,at(x).clock-1,at(x).lfoSeed))
const a=renderOffline(p,null,sr,45,.04,false),z=renderOffline(p,null,sr,45,.04,false)
assert(!a.L.every((v,j)=>v===z.L[j]))
console.log('PASS phase offsets, free-running and master coherence across renderers, fresh offline render')

// All settings use the exact same random targets. The tail of the cycle
// interpolates to its next target, including for delayed negative phases.
const close=(a:number,b:number)=>assert(Math.abs(a-b)<1e-10,a+' vs '+b)
for(const k of [-1,0,5]){
 const lo=noise(session,k),hi=noise(session,k+1)
 const sample=(phase:number,smoothing:number)=>lfoVal({...g.lfo,smoothing},k+phase,session)
 assert.equal(sample(.999,0),lo)
 assert.equal(sample(.5,.5),lo)
 close(sample(.75,.5),(lo+hi)/2)
 close(sample(.25,1),lo+(hi-lo)*.15625)
 close(sample(.5,1),(lo+hi)/2)
 close(sample(.999999,1),hi)
 close(sample(1,1),hi)
 assert.equal(lfoVal({...g.lfo,smoothing:1,once:true},k+.35,session),noise(session,0))
}
const clip={name:'Test',pcm:new Float32Array(32),rate:sr}
assert.deepEqual(unpack(pack(p,clip)).patch,p)
const smoothed=structuredClone(p)
smoothed.master.smoothing=.5
smoothed.groups[0].lfo.smoothing=1
smoothed.groups[0].grid!.nodes.find(n=>n.id===second.id)!.lfo!.smoothing=.33
assert.deepEqual(unpack(pack(smoothed,clip)).patch,smoothed)
const key=at(x).lfoSeed
x.update(compile(smoothed,sr),null);tick(x)
const liveCell=at(x),meter=x.meter()
const [seed,phase]=meter.randomTrace![g.id+':lfo']
assert.equal(seed,key)
assert.equal(phase,liveCell.clock)
const liveValue=lfoVal(smoothed.groups[0].lfo,phase,key)
close(liveCell.cv,liveValue)
close(src.gain[1],9*lfoVal(smoothed.groups[0].lfo,phase-.5,key))
close(x.current.voices[0].states[1].cells[x.plan.layers[1].program.control].panL[0],liveValue*.8)
const master=meter.randomTrace!.master
close(meter.amount,smoothed.morph+smoothed.master.depth*lfoVal(smoothed.master,master[1],master[0]))
smoothed.master.smoothing=1.01
assert.throws(()=>validate(smoothed),/平滑度/)
assert.throws(()=>unpack(pack(smoothed,clip)))
console.log('PASS smoothing 0/50/100%, negative phase, real-time edits, shared routes, presets and bounds')
