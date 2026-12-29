import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {preset} from '../src/dsp/presets'
import {Engine} from '../src/dsp/engine'
import {compile} from '../src/dsp/graph'
import {pack,unpack,validate} from '../src/dsp/file'
import {renderOffline} from '../src/dsp/offline'
import {bake,captureA,prepareWave,renderCurrent,waveFrames} from '../src/dsp/wave-build'
import {WAVE_SIZE,defaultWave} from '../src/dsp/wave-read'
import {exportWave,importWave} from '../src/dsp/wave-file'
import {waveMotion,cycleSaw} from './wave-examples'
import {program,TableUploads} from '../src/dsp/plugin-wire'
import {readVisual} from '../src/platform/visual'
const sr=48000
function compare(a:Float32Array,b:Float32Array){
 assert.equal(a.length,b.length)
 let peak=0,energy=0
 for(let i=0;i<a.length;i++){
  const d=a[i]-b[i];peak=Math.max(peak,Math.abs(d));energy+=d*d
 }
 assert(Number.isFinite(peak))
 return {peak,rms:Math.sqrt(energy/a.length)}
}
const legacy=preset(10)
const tone=renderOffline(legacy,null,sr,legacy.ref,.47,true)
const reference=JSON.parse(readFileSync('tests/fixtures/legacy-07.json','utf8'))[10]
assert.equal(createHash('sha256').update(tone.L).update(tone.R).digest('hex'),reference.sha256)
console.log('PASS old Pulse Relay sine/PM PCM unchanged')
const p=cycleSaw(),find=(p:ReturnType<typeof cycleSaw>)=>p.groups[0].grid!.nodes.find(s=>s.kind==='osc')!
const plan=compile(p,sr)
assert.equal(new Set(plan.layers[0].program.steps[2].cycles!.rows).size,5)
const plain=preset(13)
{
 const e=new Engine(plan,null,sr),l=new Float32Array(128),r=l.slice()
 e.noteOn(1,45)
 e.render(l,r)
 const spectrum=new Float32Array(6144)
 readVisual(e,p.groups[0].id,'osc',spectrum,new Float32Array(256))
 assert(Math.abs(spectrum[0]-110*2**(-13/1200))<.001&&spectrum[1]>0)
 assert(e.current.voices[0].states[0].cells[2].cycleFull)
 e.update(compile(plain,sr),null)
 e.render(l,r)
 assert(!e.current.voices[0].states[0].cells[2].cycleFull&&l.every(Number.isFinite))
}
for(const key of [45,69]){
 const fast=new Engine(plan,null,sr),direct=new Engine(compile(plain,sr),null,sr)
 for(const e of [fast,direct])e.noteOn(1,key)
 let max=0
 for(let block=0;block<90;block++){
  if(block===49)fast.bend=direct.bend=.35
  const a=new Float32Array(block%3===0?71:128),b=a.slice(),x=a.slice(),y=a.slice()
  fast.render(a,b);direct.render(x,y)
  max=Math.max(max,compare(a,x).peak,compare(b,y).peak)
  if(block===10||block===60)assert.equal(fast.current.voices[0].states[0].cells[2].settings![3],block===10?5:0)
 }
 assert(max<2e-6,'cache error '+max)
 console.log('PASS cached partials, band transitions, uneven blocks and pitch bend fallback, key',key,'max',max)
}
find(p).unison!.phase=0
assert.equal(new Set(compile(p,sr).layers[0].program.steps[2].cycles!.rows).size,1)
find(p).unison!.mode='blurred'
assert(!compile(p,sr).layers[0].program.steps[2].cycles)
find(p).unison!.mode='hz'
assert(!compile(p,sr).layers[0].program.steps[2].cycles)
find(p).unison!.mode='classic'
p.partials[2].ratio=1.5
const rational=compile(p,sr).layers[0].program.steps[2].cycles!
assert.equal(rational.tuning,.5)
assert.equal(rational.harmonics[2],3)
const directHalf=structuredClone(p)
delete find(directHalf).cycle
assert(compare(renderOffline(p,null,sr,45,.08,false).L,renderOffline(directHalf,null,sr,45,.08,false).L).peak<2e-6)
p.partials[2].ratio=3.12
assert(!compile(p,sr).layers[0].program.steps[2].cycles)
assert.throws(()=>captureA(p))
console.log('PASS identical phase sharing, nonperiodic voices and fractional ratio fallback')

const spec={...defaultWave,source:'basic' as const,position:.47,spectral:'smear' as const,depth:.6,warp:'fold' as const,amount:.32}
const built=bake(spec,'all'),sweep=bake(spec,'sweep')
assert.equal(waveFrames(sweep).length,32)
assert.equal(waveFrames(built).length,4)
assert.equal(built.warp,'off');assert.equal(built.spectral,'off')
assert.deepEqual(renderCurrent(spec),renderCurrent(built))
const pre=prepareWave(spec,false,false,false)!,post=prepareWave(built,false,false,false)!
assert.deepEqual(pre.data,post.data)
const pcm=exportWave(waveFrames(sweep))
const source=importWave(pcm,'print.wav',WAVE_SIZE,'left')
const imported=waveFrames({source:'custom',asset:source})
assert.equal(imported.length,32)
assert(compare(imported[17],waveFrames(sweep)[17]).peak<1e-6)
const motion=waveMotion()
const uploads=new TableUploads()
const send=()=>JSON.stringify(program(motion,-1,compile(motion,sr,false),uploads))
const first=send()
motion.groups[0].grid!.nodes[0].wave!.amount=.31
const update=send()
assert(update.length<first.length*.1,'redundant wave payload')
uploads.reset()
assert.equal(send().length,first.length)
console.log('PASS full upload and parameter-only edit',first.length,update.length,'characters')
const clip={name:'test',rate:sr,pcm:new Float32Array(128)}
const file=pack(motion,clip)
assert.equal(file[3],57)
assert.deepEqual(unpack(file).patch,motion)
file[3]=56
assert.throws(()=>unpack(file),/PTA9/)
const live=renderOffline(motion,null,sr,45,.16,false)
assert(live.L.some(v=>Math.abs(v)>.01)&&live.L.every(Number.isFinite))
const grid=motion.groups[0].grid!
grid.links=grid.links.filter(l=>!['frame','warp','spectrum'].includes(l.port))
const still=renderOffline(motion,null,sr,45,.16,false)
assert(compare(live.L,still.L).rms>.001)
grid.nodes[0].wave!.asset!.pcm='AAAA'
assert.throws(()=>validate(motion))
console.log('PASS spectral + phase Warp, bake and sweep, 32-frame WAV, live modulation and PTA9 round trip')
