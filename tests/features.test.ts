import assert from 'node:assert/strict'
import {randomize,makePatch,detunePartial,type Partial,route} from '../src/dsp/model'
import {Engine} from '../src/dsp/engine'
import {pack,unpack,validate} from '../src/dsp/file'
import {ensureGrid,unit,connectGrid} from '../src/dsp/grid'
import {renderOffline} from '../src/dsp/offline'
import {compile} from '../src/dsp/graph'
import {preset} from '../src/dsp/presets'
import {lfoVal} from '../src/dsp/math'
const sr=48000
const clip={pcm:new Float32Array(256),name:'blank',rate:sr}
const p=makePatch('t','saw',16),freedom:Partial={id:513,ratio:3.14159,amp:.1,phase:40}
p.partials.push(freedom)
for(const mode of ['amp','phase','ratio'] as const){
 const prev=structuredClone(p.partials)
 randomize(p.partials,mode,[3,513],()=>.25)
 for(let i=0;i<p.partials.length;i++){
  const a=p.partials[i],old=prev[i]
  if(a.id!==3&&a.id!==513)assert.deepEqual(a,old)
  else for(const key of ['amp','phase','ratio'] as const){
   if(key===mode)assert.notEqual(a[key],old[key])
   else assert.equal(a[key],old[key])
  }
 }
}
assert.equal(freedom.phase,-90)
assert(Math.abs(freedom.ratio/3.14159-2**(-50/1200))<1e-12)
detunePartial(freedom,0)
assert.equal(freedom.ratio,3.14159)
console.log('✓ isolated randomness, selection, free partial detune reference')
const q=preset(12),o=q.groups[0].lfo
assert.equal(o.step,60)
assert.equal(lfoVal(o,.5),-1)
assert(Math.abs(lfoVal(o,.5-6*o.step/360)+1)<1e-8)
const before=lfoVal(o,.4)
o.positions![1]=.39123
assert(Math.abs(lfoVal(o,.4))<Math.abs(before))
o.bends![1]=.7
assert(Math.abs(lfoVal(o,.4))<.01)
const data=pack(q,clip)
assert.equal(data[3],54)
assert.deepEqual(unpack(data).patch,q)
o.positions![1]=.65
assert.throws(()=>validate(q),/横坐标/)
console.log('✓ nonuniform breakpoints, curve bends, six-partial sweep and rejection of invalid times')
const r=makePatch('unison','sine',16)
const g=r.groups[0],grid=ensureGrid(g),osc=grid.nodes.find(n=>n.kind==='osc')!
const sound=()=>renderOffline(r,null,sr,69,.45,false)
const one=sound()
osc.unison={count:1,width:1,detune:45,phase:.8}
assert.deepEqual(sound(),one)
osc.unison={count:4,width:0,detune:0,phase:0}
const coherent=sound()
assert(coherent.L.every((v,i)=>Math.abs(v-one.L[i])<1e-6))
osc.unison={count:3,width:1,detune:35,phase:.6}
const wide=sound()
assert.notDeepEqual(wide.L,wide.R)
const frequency=(a:Float32Array,hz:number)=>{
 let x=0,y=0
 for(let j=3000;j<a.length;j++){
  const theta=2*Math.PI*hz*j/sr;x+=Math.cos(theta)*a[j];y+=Math.sin(theta)*a[j]
 }
 return Math.hypot(x,y)
}
const hi=440*2**(35/1200),lo=440*2**(-35/1200)
assert(frequency(wide.L,lo)>frequency(wide.L,hi)*5)
assert(frequency(wide.R,hi)>frequency(wide.R,lo)*5)
assert(frequency(wide.L,440)>frequency(wide.L,hi)*4)
const plan=compile(r,sr)
assert.equal(plan.size,48)
const e=new Engine(plan,null,sr)
assert(e.noteOn(1,69))
const L=new Float32Array(128),R=L.slice()
for(let i=0;i<25;i++)e.render(L,R)
assert.equal(e.meter().oscillators,3)
const next=structuredClone(r)
next.groups[0].grid!.nodes.find(n=>n.kind==='osc')!.unison!.count=8
assert(e.update(compile(next,sr),null))
for(let i=0;i<10;i++){e.render(L,R);assert(L.every(Number.isFinite))}
assert.equal(e.meter().oscillators,8)
assert.equal(e.count,1)
e.noteOff(1)
for(let i=0;i<155;i++)e.render(L,R)
assert.equal(e.count,0)
const single=makePatch('tone','sine',8),sg=single.groups[0]
sg.grid={nodes:[unit('tone',0,0,'sin'),unit('out',0,0,'out')],links:[]}
connectGrid(sg.grid,'sin','out','audio')
sg.grid.nodes[0].unison={count:8,width:1,phase:.4,detune:19}
assert.equal(compile(single,sr).size,8)
const t=renderOffline(single,null,sr,69,.15,false)
assert.notDeepEqual(t.L,t.R)
const pm=preset(4),modulator=ensureGrid(pm.groups[2]).nodes.find(n=>n.kind==='osc')!
const plain=renderOffline(pm,null,sr,40,.15,false)
modulator.unison={count:4,width:.75,phase:.7,detune:20}
const stacked=renderOffline(pm,null,sr,40,.15,false)
assert.notDeepEqual(plain.L,stacked.L)
assert(stacked.L.every(Number.isFinite))
console.log('✓ Unison coherent levels, stereo frequencies, oscillator counts, live state, sine and matrix modulation')
const poly=preset(0)
assert.equal(poly.voices,16)
poly.voices=64
const caps=[1,2,4].map(n=>compile(poly,sr,false,n).voices)
assert.deepEqual(caps,[64,64,64])
assert.equal(unpack(pack(poly,clip)).patch.voices,64)
console.log('✓ player-defined capacity across render modes',caps)

// Parallel mode sums the worker outputs before a single master soft limit.
// Check the same note IDs and event offsets on one engine and four separate ones.
import {softLimit} from '../src/dsp/math'
for(const i of [0,4,13,14,15,16]){
 const p=preset(i);p.voices=12
 const mono=new Engine(compile(p,sr),null,sr)
 const workers=Array.from({length:4},()=>new Engine(compile(p,sr),null,sr))
 const voices=Math.min(8,mono.plan.voices)
 let diff=0,peak=0
 const a=new Float32Array(128),b=a.slice(),left=a.slice(),right=a.slice()
 for(let j=0;j<voices;j++){
  assert(mono.noteOn(j+1,37+j,.6))
  assert(workers[j%4].noteOn(j+1,37+j,.6))
 }
 for(let t=0;t<110;t++){
  if(t===70)for(let j=0;j<voices;j++){
   mono.noteOff(j+1);workers[j%4].noteOff(j+1)
  }
  mono.render(L,R);left.fill(0);right.fill(0)
  for(const w of workers){
   w.render(a,b,true)
   for(let k=0;k<a.length;k++){left[k]+=a[k];right[k]+=b[k]}
  }
  for(let k=0;k<L.length;k++){
   diff=Math.max(diff,Math.abs(softLimit(left[k])-L[k]),Math.abs(softLimit(right[k])-R[k]))
   peak=Math.max(peak,Math.abs(L[k]))
  }
 }
 assert(diff<.000002&&peak>.001)
 console.log('✓',p.name,voices,'notes pre-master merge max error',diff)
}
