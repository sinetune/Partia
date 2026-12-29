import assert from 'node:assert/strict'
import {makePatch,route,type Patch} from '../src/dsp/model'
import {preset,library} from '../src/dsp/presets'
import {addUnit,ensureGrid,initialGrid,compileGrid,connectGrid,removeUnit,type Port} from '../src/dsp/grid'
import {compile} from '../src/dsp/graph'
import {renderOffline} from '../src/dsp/offline'
import {Engine} from '../src/dsp/engine'
import {pack,unpack,validate} from '../src/dsp/file'
const sr=48000,clip={name:'blank',pcm:new Float32Array(64),rate:sr}
const play=(p:Patch,tail=false)=>renderOffline(p,null,sr,69,.3,tail)
const amp=(a:Float32Array)=>Math.max(...a.subarray(0,60000).map(Math.abs))
function bin(a:Float32Array,hz:number){
 let x=0,y=0
 for(let i=2400;i<12000;i++){
  const t=i*2*Math.PI*hz/sr
  x+=a[i]*Math.cos(t);y+=a[i]*Math.sin(t)
 }
 return 2*Math.hypot(x,y)/9600
}
for(const i of library.keys()){
 const p=preset(i),before=play(p)
 p.voices=4
 if(p.groups.some(g=>g.grid))continue
 assert.equal(pack(p,clip)[3],52)
 p.groups.forEach(ensureGrid)
 assert.deepEqual(play(p),before)
 const data=pack(p,clip)
 assert.equal(data[3],53)
 const opened=unpack(data).patch
 assert.deepEqual(opened,p)
 assert.deepEqual(play(opened),before)
}
console.log('✓ all nine legacy programs expand and round-trip as PTA5')
const p=makePatch('Grid','sine',16),g=p.groups[0],grid=ensureGrid(g)
const link=(a:string,b:string,port:Port)=>connectGrid(grid,a,b,port)
const dry=play(p)
const osc=addUnit(g,'osc',420,500)
osc.value=12;osc.pan=1
link('source',osc.id,'partial')
assert.deepEqual(dry,play(p),'unconnected oscillator must not reach output')
link(osc.id,'out','audio')
const both=play(p)
assert(bin(both.R,880)>.06&&bin(both.L,880)<.002&&bin(both.L,440)>.05)
const env=addUnit(g,'env',0,0)
env.env={a:.002,d:.02,s:.42,r:.72}
link(env.id,osc.id,'amp')
const released=play(p,true)
assert(released.R.length===Math.ceil((.3+.72+.03)*sr))
assert(amp(released.R.subarray(33000,35500))>.001&&amp(released.L.subarray(33000,35500))<1e-6)
const lfo=addUnit(g,'lfo',0,0)
lfo.lfo!.rate=4
link(lfo.id,osc.id,'pitch').depth=700
const bent=play(p)
assert.deepEqual(bent.L,both.L)
assert(bin(bent.R,880)<bin(both.R,880)*.4)
link('lfo',lfo.id,'rate').depth=2
assert.notDeepEqual(play(p).R,bent.R)
console.log('✓ parallel oscillator, isolated pan, two ADSRs, two LFOs and release duration')
const tone=addUnit(g,'tone',0,0)
tone.value=-12
for(const port of ['fm','pm','am','rm'] as const){
 const a=play(p)
 const wire=link(tone.id,'osc',port)
 const b=play(p)
 assert.notDeepEqual(a.L,b.L)
 assert(b.L.every(Number.isFinite))
 grid.links=grid.links.filter(w=>w.id!==wire.id)
}
const ratio=addUnit(g,'ratio',0,0)
link('source',ratio.id,'partial')
link(ratio.id,'osc','partial')
assert(bin(play(p).L,880)>.05&&bin(play(p).L,440)<.002)
const vca=addUnit(g,'vca',0,0)
const zero=addUnit(g,'constant',0,0);zero.value=0
grid.links=grid.links.filter(w=>w.to!=='out'||w.port!=='audio')
assert.equal(amp(play(p).R),0)
link('osc',vca.id,'audio');link(zero.id,vca.id,'amp');link(vca.id,'out','audio')
assert.equal(amp(play(p).R),0)
zero.value=1;assert(amp(play(p).R)>.05)
const effect=addUnit(g,'filter',0,0)
link(vca.id,effect.id,'audio');link(effect.id,vca.id,'audio')
assert.throws(()=>validate(p),/反馈/)
removeUnit(g,effect.id)
const bad=link('source','out','audio')
assert.throws(()=>validate(p),/类型/)
grid.links=grid.links.filter(w=>w.id!==bad.id)
assert.throws(()=>removeUnit(g,'out'))
removeUnit(g,'osc')
assert(amp(play(p).L)===0)
assert(!grid.links.some(w=>w.from==='osc'||w.to==='osc'))
console.log('✓ all four audio-rate inputs, operator reroute, VCA, unplug, delete, cycle and type guards')
const q=makePatch('Empty','sine',8),h=q.groups[0]
const empty=ensureGrid(h)
for(const n of [...empty.nodes])if(n.kind!=='out')removeUnit(h,n.id)
assert.equal(amp(play(q).L),0)
const sine=addUnit(h,'tone',0,0)
connectGrid(empty,sine.id,'out','audio')
assert(bin(play(q).L,440)>.05)
const engine=new Engine(compile(q,sr),null,sr)
const L=new Float32Array(128),R=L.slice()
engine.noteOn(1,69)
for(let i=0;i<40;i++)engine.render(L,R)
const phase=engine.current.voices[0].states[0].cells[0].phase[0]
const q2=structuredClone(q)
addUnit(q2.groups[0],'env',0,0)
assert(engine.update(compile(q2,sr),null))
const idx=compileGrid(q2.groups[0]).steps.findIndex(s=>s.u.id===sine.id)
assert.equal(engine.current.voices[0].states[0].cells[idx].phase[0],phase)
engine.noteOff(1)
for(let i=0;i<150;i++)engine.render(L,R)
assert.equal(engine.count,0)
console.log('✓ empty patch, standalone sine, phase migration and note-off')

const gatePatch=makePatch('gate','sine',8)
const grp=gatePatch.groups[0],d=ensureGrid(grp)
grp.env={a:.01,d:.01,s:1,r:.02}
grp.lfo.rate=6;grp.lfo.shape='square'
connectGrid(d,'lfo','env','trigger')
const gated=play(gatePatch).L
assert(amp(gated.subarray(600,3000))>.05)
assert(amp(gated.subarray(6300,7600))<1e-5)
assert(amp(gated.subarray(9600,11000))>.05)
const v=makePatch('VCA','sine',8),vg=v.groups[0],vd=ensureGrid(vg)
const amplifier=addUnit(vg,'vca',300,200)
vd.links=vd.links.filter(l=>l.to!=='osc'||l.port!=='amp').filter(l=>l.from!=='osc')
connectGrid(vd,'osc',amplifier.id,'audio');connectGrid(vd,'env',amplifier.id,'amp');connectGrid(vd,amplifier.id,'out','audio')
assert(amp(play(v,true).L.subarray(17000,18500))>.005)
const ext=preset(4),source=ext.groups[2]
const node=addUnit(source,'lfo',0,0)
node.lfo!.shape='square';node.lfo!.rate=.2
const ctrl=route(source.id,ext.groups[0].id,'control')
ctrl.controlUnit=node.id;ctrl.depth=12
ext.routes.push(ctrl)
const modulated=play(ext)
assert.deepEqual(modulated,play(unpack(pack(ext,clip)).patch))
delete ctrl.controlUnit
assert.notDeepEqual(modulated,play(ext))
console.log('✓ LFO retriggers ADSR, post-oscillator VCA releases, cross-group control source selection')
const cold=new Engine(compile(preset(0),sr),null,sr)
cold.noteOn(101,50)
cold.noteOff(101,.024)
let top=0
for(let j=0;j<320;j++){
 cold.render(L,R)
 if(j===3)assert.equal(cold.meter().held,1)
 if(j===12)assert.equal(cold.meter().held,0)
 top=Math.max(top,amp(L))
}
assert(top>.001&&cold.count===0)
console.log('✓ a live note released before its first block renders a short audible attack')

import {names,output,type Kind} from '../src/dsp/grid'
import {OPS} from '../src/dsp/model'
const allKinds=[...Object.keys(names),...Object.keys(OPS)].filter(k=>k!=='out') as Kind[]
for(const kind of allKinds){
 const v=makePatch('library','saw',16),g=v.groups[0],graph=ensureGrid(g)
 const n=addUnit(g,kind,0,0)
 if(output(kind)==='partial'){
  if(kind!=='source')connectGrid(graph,'source',n.id,'partial')
  connectGrid(graph,n.id,'osc','partial')
 }else if(output(kind)==='control'){
  connectGrid(graph,n.id,'osc','pitch')
 }else{
  if(kind==='osc'||kind==='residue')connectGrid(graph,'source',n.id,'partial')
  else if(!['tone','receive'].includes(kind))connectGrid(graph,'osc',n.id,'audio')
  connectGrid(graph,n.id,'out','audio')
 }
 validate(v)
 const {patch:loaded}=unpack(pack(v,clip))
 assert.deepEqual(loaded,v)
 const sound=renderOffline(loaded,null,sr,60,.055,false)
 assert(sound.L.every(Number.isFinite)&&sound.R.every(Number.isFinite))
 removeUnit(g,n.id)
 validate(v)
 assert(!graph.links.some(l=>l.from===n.id||l.to===n.id))
}
console.log('✓',allKinds.length,'library kinds can be added, patched, saved, rendered and removed')
