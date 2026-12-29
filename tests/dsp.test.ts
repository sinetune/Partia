import assert from 'node:assert/strict'
import fs from 'node:fs'
import wabt from 'wabt'
import {makePatch,group,makeOp,route,hz,shapePartials,clamp,type Patch,type Clip,type Bank} from '../src/dsp/model'
import {compile,matrixFor,basicWeight,ordered} from '../src/dsp/graph'
import {weightAt} from '../src/dsp/router'
import {Engine} from '../src/dsp/engine'
import {renderOffline} from '../src/dsp/offline'
import {analyze,pair} from '../src/dsp/analysis'
import {makeClip} from '../src/dsp/material'
import {preset,library} from '../src/dsp/presets'
import {pack,unpack} from '../src/dsp/file'
import {mixFreq} from '../src/dsp/math'
const watt=await wabt()
const wat=watt.parseWat('kernel.wat',fs.readFileSync('src/dsp/matrix.wat','utf8'),{simd:true})
const binary=wat.toBinary({write_debug_names:false}).buffer
const wasm=new WebAssembly.Module(new Uint8Array(binary))
const sr=48000
let tests=0
function test(name:string,f:()=>void){try{f();console.log('✓',name);tests++}catch(e){console.error('×',name);throw e}}
function near(x:number,y:number,tol=.00001){assert(Math.abs(x-y)<tol,'got '+x+', expected '+y+' ±'+tol)}
const rms=(s:Float32Array)=>Math.sqrt(s.reduce((a,b)=>a+b*b,0)/s.length)
const peak=(s:Float32Array)=>s.reduce((p,x)=>Math.max(p,Math.abs(x)),0)
function freq(s:Float32Array,hz:number,fs=sr){
 let x=0,y=0
 for(let i=0;i<s.length;i++){x+=s[i]*Math.cos(2*Math.PI*i*hz/fs);y+=s[i]*Math.sin(2*Math.PI*i*hz/fs)}
 return 2*Math.hypot(x,y)/s.length
}
function probe(p:Patch,bank:Bank|null=null,midi=p.ref,n=100,rate=sr,simd:WebAssembly.Module|undefined=wasm){
 const en=new Engine(compile(p,rate,!!simd),bank,rate,simd,true)
 en.noteOn(1,midi)
 const output=new Float32Array(n*128),r=new Float32Array(128)
 for(let k=0;k<n;k++)en.render(output.subarray(k*128,k*128+128),r)
 assert(output.every(Number.isFinite));assert(peak(output)<1)
 return {output,en,st:en.current.voices[0].states}
}
const tone=(f:number,rate:number=sr):Clip=>({pcm:Float32Array.from({length:rate},(_,k)=>.6*Math.sin(2*Math.PI*k*f/rate)),rate,name:'test'})
test('H1→B geometric interpolation and measured frequency',()=>{
 const p=preset(7),bank=pair(analyze(makeClip('test')),p.partials,p.ref)
 for(const m of [0,.25,.5,.75,1]){
  p.morph=m
  const f=mixFreq(440,550,m)
  const {st,output}=probe(p,bank,p.ref,375)
  near(st[0].freq[0],f,.6);assert(freq(output,f)>.05)
  if(m===.5){assert(freq(output,440)<.004);assert(freq(output,550)<.004)}
 }
})
test('Low tones / silence / impulse / very short noise / 96 kHz',()=>{
 for(const fs of [44100,48000,96000]){
  const p=makePatch('test','sine',16);p.ref=24;p.morph=1
  const a=analyze(tone(32.7,fs)),b=pair(a,p.partials,p.ref)
  assert(b.tracks>0);assert(b.noise.every(t=>Number.isFinite(t)&&t<1))
  const {output}=probe(p,b,p.ref,120,fs)
  assert(freq(output,32.7,fs)>.035)
  const silence=pair(analyze(tone(0,fs)),p.partials,p.ref)
  assert.equal(peak(probe(p,silence,p.ref,25,fs).output),0)
 }
 for(const n of [1,48,960,2160]){
  const p=makePatch();p.morph=1;p.frozen=false;p.position=0
  const pcm=Float32Array.from({length:n},(_,i)=>i===0?1:Math.sin(i*i)*.4)
  const bank=pair(analyze({pcm,rate:sr,name:'burst'}),p.partials,p.ref)
  assert(bank.noise.every(Number.isFinite));const {output}=probe(p,bank,57,20)
  if(n>1)assert(rms(output)>.001)
 }
})
test('Every preset and its source render and survive .partia save / load',()=>{
 for(let i=0;i<library.length;i++){
  const p=preset(i),c=makeClip(library[i].clip),model=analyze(c),b=pair(model,p.partials,p.ref)
  const {patch,clip}=unpack(pack(p,c))
  assert.deepEqual(clip.pcm,c.pcm);assert.deepEqual(patch,p)
  const a=probe(p,b,p.ref,135).output
  const z=probe(patch,b,p.ref,135).output
  assert.deepEqual(z,a);assert(rms(a)>.0005,library[i].name+' too quiet')
 }
 assert.throws(()=>unpack(new Uint8Array([0,1,2])))
})
test('Fresh note and release, overload admission and Note Off ownership',()=>{
 const p=makePatch('test','sine',16);p.voices=2;p.groups[0].env.r=.1
 const engine=new Engine(compile(p,sr),null,sr)
 assert(engine.noteOn(1,60));assert(engine.noteOn(2,60));assert(!engine.noteOn(3,60))
 engine.noteOff(3);assert.equal(engine.meter().held,2)
 const l=new Float32Array(128),r=l.slice()
 engine.render(l,r);engine.noteOff(1)
 assert.equal(engine.meter().held,1)
 for(let k=0;k<70;k++)engine.render(l,r)
 assert.equal(engine.count,1);assert(engine.noteOn(4,61))
 engine.panic();engine.render(l,r);assert.equal(peak(l),0)
})
test('Independent overlapping groups and ±20 cent beating',()=>{
 const p=makePatch('pair','sine',1);p.ref=69
 p.groups=[group('a'),group('b')];p.groups[0].cents=-20;p.groups[1].cents=20
 let {st,en,output}=probe(p,null,p.ref,375)
 near(st[1].freq[0]-st[0].freq[0],10.1664,.001)
 for(const x of st)assert(freq(output,x.freq[0])>.05)
 assert(en.update(compile({...p,groups:[{...p.groups[0],mute:true},p.groups[1]]},sr),null))
 assert.equal(en.meter().held,1)
})
test('Frequency selection uses the input at the current processing stage',()=>{
 const p=preset(5),n=compile(p,sr).layers.findIndex(x=>x.g.id===p.groups[0].id)
 const count=()=>probe(p,null,33,15).st[n].dataA.filter(x=>x>0).length
 assert.equal(count(),12);p.groups[0].ops.reverse();assert.equal(count(),5)
})
test('Freeze holds position, never holds phase, playback works in reverse',()=>{
 const p=preset(7),b=pair(analyze(makeClip('test')),p.partials,p.ref)
 const {en,st}=probe(p,b)
 const prev=st[0].phase[0]
 const l=new Float32Array(128),r=l.slice();en.render(l,r)
 assert.notEqual(prev,st[0].phase[0]);assert.equal(en.meter().position,.5)
 const q={...p,frozen:false,speed:-1}
 en.update(compile(q,sr),b)
 for(let i=0;i<60;i++)en.render(l,r)
 near(en.meter().position,.42,.001)
})
test('All six route rules, overrides and arbitrary weights',()=>{
 const ids=[3,4,5,6,7,9,10],dst=[1,2,3,4,5,6,9,10,11]
 for(const mode of ['mix','pair','offset','broadcast','near','draw'] as const)for(const basis of ['id','slot'] as const)for(const wrap of [false,true]){
  const x=route('source','target');Object.assign(x,{mode,basis,wrap,single:5,edits:{'4_3':-.2,'5_5':0}})
  const m=matrixFor(x,ids,dst)
  for(let i=0;i<dst.length;i++)for(let j=0;j<ids.length;j++){
   const expected=x.edits[dst[i]+'_'+ids[j]]??basicWeight(x,ids,dst[i],j,i)
   near(weightAt(m,i,j,ids.length),expected)
  }
 }
})
test('Audio-rate FM, PM, AM, RM and mute vs disabled',()=>{
 const p=makePatch('ar','saw',12);p.ref=33
 const mod=group('mod',3,3),carrier=group('carrier',8,8)
 mod.output=false;carrier.gain=6;p.groups=[carrier,mod]
 for(const kind of ['am','rm','fm','pm'] as const){
  const r=route(mod.id,carrier.id,kind);Object.assign(r,{mode:'broadcast',single:3,unit:true,depth:kind==='fm'?165:1});p.routes=[r]
  mod.mute=true;mod.active=true
  const s=probe(p,null,p.ref,375).output
  assert(freq(s,275)>.004&&freq(s,605)>.004,kind+' missing sidebands')
  if(kind==='rm')assert(freq(s,440)<.001)
  mod.active=false
  assert(freq(probe(p,null,p.ref,375).output,440)>.01)
 }
})
test('Dense signed matrix agrees with the scalar path, all modulation types',()=>{
 const p=makePatch('matrix','saw',32)
 const a=group('src',1,29),b=group('dst',2,32)
 a.output=false;p.groups=[b,a]
 for(const kind of ['am','rm','pm','fm'] as const){
  const link=route(a.id,b.id,kind);link.mode='draw';p.routes=[link]
  for(let i=2;i<=32;i++)for(let j=1;j<=29;j++)link.edits[i+'_'+j]=.18*Math.cos(i*.346*j)
  const graph=compile(p,sr,true)
  assert(graph.layers[1].sends[0].matrix?.dense)
  const x=renderOffline(p,null,sr,49,.25,false,wasm),y=renderOffline(p,null,sr,49,.25,false)
  near(peak(x.L.map((a,i)=>a-y.L[i])),0,.000001)
 }
})
test('Cycle protection and deliberate routing regression',()=>{
 const p=preset(4)
 p.routes.push(route(p.groups[0].id,p.groups[2].id,'audio'))
 assert.throws(()=>ordered(p))
 const q=preset(5)
 q.groups[3].source=q.groups[1].id
 assert.throws(()=>ordered(q))
})
test('Rendered samples are independent of UI; 1×, 2× and 4× stable',()=>{
 const p=makePatch('quality','sine',16)
 for(const q of [1,2,4] as const)for(const fs of [44100,48000,96000]){
  p.quality=q
  const {L,R}=renderOffline(p,null,fs,69,.3,true)
  assert(peak(L)<.8&&rms(L)>.01);assert.equal(L.length,R.length)
  assert(freq(L,440,fs)>.025)
 }
})
test('Splitting a modulated layer preserves relative LFO ranks and PCM',()=>{
 const p=makePatch('split','saw',32)
 const a=p.groups[0]
 a.lfo={...a.lfo,active:true,depth:9,step:60,rate:1.2}
 const alone=probe(p,null,45,160).output
 const subset=[2,3,4,6,9,12,14]
 const b=structuredClone(a)
 b.id='split'
 a.rankIds=b.rankIds=p.partials.map(q=>q.id)
 a.exclude=subset;b.filter='custom';b.ids=subset;b.noise=0
 p.groups.push(b)
 const split=probe(p,null,45,160).output
 assert(peak(split.map((v,i)=>v-alone[i]))<.000002)
 const reload=unpack(pack(p,tone(220)))
 assert.deepEqual(reload.patch,p)
})
test('An over-budget patch updates immediately and keeps all sounding voices at 4×',()=>{
 const p=preset(8)
 const eng=new Engine(compile(p,sr),null,sr)
 const l=new Float32Array(128),r=l.slice()
 assert(eng.noteOn(1,60))
 for(let j=0;j<40;j++)eng.render(l,r)
 const q=makePatch('oversized','saw',512)
 q.quality=4
 q.groups=[group('a'),group('b'),group('c')]
 const big=compile(q,sr)
 assert(big.estimate>big.budget)
 assert(eng.update(big,null))
 assert.equal(eng.plan.patch.quality,4)
 assert.equal(eng.plan.size,1536)
 assert.equal(eng.count,1)
 assert.equal(eng.plan.patch.name,'oversized')
 eng.render(l,r);assert(peak(l)>.001)
 eng.noteOff(1)
 for(let j=0;j<160;j++)eng.render(l,r)
 assert.equal(eng.count,0)
 assert(eng.noteOn(2,69))
})
test('Modulation of LFO rate and actual block length are respected',()=>{
 const p=makePatch('rate','sine',16)
 const g=p.groups[0],r=route(g.id,g.id,'control')
 r.controls='macro';r.depth=4;r.target='rate';p.macro=.5
 p.routes=[r];g.lfo.rate=1
 const engine=new Engine(compile(p,sr),null,sr)
 engine.noteOn(1,57)
 for(const n of [32,64,73,128,256,257]){
  const x=new Float32Array(n)
  engine.render(x,x.slice());assert(x.every(Number.isFinite))
 }
 near(engine.current.voices[0].states[0].lfoClock,(32+64+73+128+256+257)*3/sr,1e-8)
})
console.log(tests+' DSP checks passed')
