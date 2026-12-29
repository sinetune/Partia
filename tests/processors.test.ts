import assert from 'node:assert/strict'
import {makePatch,group,route,type Patch} from '../src/dsp/model'
import {ensureGrid,addUnit,connectGrid,unit} from '../src/dsp/grid'
import {compile} from '../src/dsp/graph'
import {Engine} from '../src/dsp/engine'
import {pack,unpack,validate} from '../src/dsp/file'
import {renderOffline} from '../src/dsp/offline'
import {defaults,maskGain,type Phaser,type Processor,type Filter,type Equalizer,type Delay} from '../src/dsp/processors'
import {FilterState,TimeState,response} from '../src/dsp/effects'

const sr=48000,clip={name:'fixture',rate:sr,pcm:new Float32Array(128)}
const L=new Float32Array(128),R=L.slice()
const near=(a:number,b:number,tol=1e-8)=>assert(Math.abs(a-b)<tol,a+' ≠ '+b)
const engine=(p:Patch,key=69)=>{
 const e=new Engine(compile(p,sr),null,sr)
 assert(e.noteOn(1,key,.86))
 e.render(L,R)
 return e
}
function cell(e:Engine,id:string,layer=0){
 const i=e.plan.layers[layer].program.steps.findIndex(s=>s.u.id===id)
 return e.current.voices[0].states[layer].cells[i]
}
function partialPatch(){
 const p=makePatch('scan','saw',8),g=p.groups[0]
 p.partials.push({id:513,amp:.5,ratio:2.5,phase:60})
 g.filter='custom';g.ids=[1,2,4,7,513]
 const grid=ensureGrid(g),node=addUnit(g,'phaser',0,0)
 const fx=node.fx as Phaser
 Object.assign(fx,{speed:0,offset:0,width:.5})
 connectGrid(grid,'source',node.id,'partial')
 connectGrid(grid,node.id,'osc','partial')
 connectGrid(grid,node.id,'out','partial')
 const gains=(key=69)=>{
  const e=engine(p,key),a=cell(e,node.id),b=cell(e,'source')
  return Array.from(a.amp,(x,i)=>x/b.amp[i])
 }
 return {p,g,grid,node,fx,gains}
}
{
 const {p,g,grid,node,fx,gains}=partialPatch()
 const init=gains()
 assert.deepEqual(init,gains(57))
 near(init[0],0);near(init[1],.75);near(init[2],1);near(init[3],0);near(init[4],1)
 p.partials[0].ratio=1.22
 assert.deepEqual(init,gains())
 p.partials[0].ratio=1
 fx.scale='hz';fx.hz=1100;fx.width=.1
 assert.deepEqual(gains(),[1,1,1,1,0])
 assert.deepEqual(gains(57),[1,1,1,1,1])
 fx.hz=880
 assert.deepEqual(gains(),[1,0,0,1,1])
 const ratio=addUnit(g,'ratio',0,0)
 connectGrid(grid,'source',ratio.id,'partial');connectGrid(grid,ratio.id,node.id,'partial')
 assert.deepEqual(gains(),[0,0,0,0,1])
 fx.scale='octave';fx.octave=2
 assert.deepEqual(gains(),[1,0,1,1,1])
 connectGrid(grid,'source',node.id,'partial')
 connectGrid(grid,node.id,ratio.id,'partial');connectGrid(grid,ratio.id,'osc','partial')
 assert.deepEqual(gains(),[0,1,0,1,1])
 assert.deepEqual(gains(81),[1,0,1,1,1])
 fx.octave=1
 assert.deepEqual(gains(),[0,0,0,1,1])
 assert.deepEqual(gains(),gains(81))
 fx.wet=.5;near(gains()[0],.5)
 node.on=false
 assert.deepEqual(gains(),[1,1,1,1,1])
 node.on=true;fx.wet=0
 assert.deepEqual(gains(),[1,1,1,1,1])
 console.log('✓ Phaser stable IDs, sparse H1/2/4/7 + F1, pitch tracking, log axis, multiplier order and bypass')
}
{
 const {p,g,grid,node,fx}=partialPatch()
 for(const port of ['width','offset','speed'] as const){
  const control=addUnit(g,'constant',0,0)
  control.value=1
  const cord=connectGrid(grid,control.id,node.id,port)
  cord.depth=port==='width'?.3:port==='offset'?.1:-1.25
  const c=cell(engine(p),node.id)
  const motion=port==='speed'?-1.25*128/sr:0
  near(c.amp[1]*2,maskGain(1/6-(port==='offset'?.1:0)-motion,port==='width'?.8:.5,1))
  cord.depth=0
 }
 for(const c of grid.links)if(c.to===node.id&&c.port!=='partial')c.depth=c.port==='width'?.3:c.port==='speed'?-1.25:.1
 connectGrid(grid,'env',node.id,'width').depth=-.1
 g.lfo.phase=90;g.lfo.rate=.2
 connectGrid(grid,'lfo',node.id,'offset').depth=.05
 const e=engine(p),c=cell(e,node.id)
 near(c.clock,1-1.25*128/sr)
 near(c.amp[1]*2,maskGain(1/6-c.clock-.1-cell(e,'lfo').cv*.05,.8-cell(e,'env').cv*.1,1))
 fx.paused=true
 e.render(L,R)
 near(c.clock,1-1.25*128/sr);near(c.settings![4],0)
 fx.paused=false;fx.reverse=true
 e.render(L,R)
 near(c.clock,0);near(c.settings![4],1.25)
 fx.reverse=false
 for(let i=0;i<100;i++)e.render(L,R)
 const pos=c.clock
 fx.speed=1.25
 e.update(compile(p,sr),null)
 for(let i=0;i<10;i++)e.render(L,R)
 near(c.clock,pos)
 fx.speed=2.25
 addUnit(g,'velocity',0,0)
 e.update(compile(p,sr),null)
 e.render(L,R);near(cell(e,node.id).clock,pos+128/sr)
 const data=pack(p,clip)
 assert.equal(data[3],55);assert.deepEqual(unpack(data).patch,p)
 data[3]=54;assert.throws(()=>unpack(data),/PTA7/)
 fx.octave=0
 assert.throws(()=>validate(p));assert.throws(()=>unpack(pack(p,clip)))
 console.log('✓ width, offset, speed, simultaneous signed CVs, stop, reverse, live state and PTA7 recall')
}
{
 const p=makePatch('poly','sine',1)
 for(const n of [0,73,Number.MAX_SAFE_INTEGER]){
  p.voices=n
  const file=pack(p,clip)
  assert.equal(file[3],55)
  const restored=unpack(file).patch
  assert.equal(restored.voices,n)
  const e=new Engine(compile(restored,sr),null,sr)
  assert.equal(e.current.voices.length,0)
  const count=n===73?73:190
  for(let i=0;i<count;i++)assert(e.noteOn(i,60))
  if(n===73)assert(!e.noteOn(900,70))
  e.render(L,R);assert.equal(e.count,count)
  const next=structuredClone(p)
  next.voices=1;next.quality=2
  assert(e.update(compile(next,sr),null))
  assert.equal(e.count,count);assert(!e.noteOn(901,66))
  e.render(L,R);assert(L.every(Number.isFinite))
  e.panic();e.render(L,R);assert.equal(e.count,0);assert(L.every(x=>x===0))
 }
 for(const n of [-1,.5,Infinity,NaN,Number.MAX_SAFE_INTEGER+1]){
  p.voices=n
  assert.throws(()=>validate(p));assert.throws(()=>compile(p,sr));assert.throws(()=>unpack(pack(p,clip)))
 }
 console.log('✓ on-demand voices, unlimited and arbitrary limits, lowering during edits, panic, malformed files')
}

function filtered(fx:Filter|Equalizer,hz:number,rate:number){
 const f=new FilterState(),left=new Float32Array(rate/2),right=left.slice()
 for(let i=0;i<left.length;i++)left[i]=Math.sin(2*Math.PI*i*hz/rate)
 f.process(left,right,left.length,rate,fx,fx.cutoff,fx.q,fx.kind==='eq'?fx.boost:fx.wet)
 assert(right.every(x=>!x))
 const start=Math.round(rate/4)
 let ss=0
 for(let i=start;i<left.length;i++)ss+=left[i]*left[i]
 const amp=Math.sqrt(ss*2/(left.length-start))
 near(amp,response(fx,rate)(hz),2e-5)
 return amp
}
for(const rate of [44100,48000,96000]){
 const fx:Filter={...defaults.svf,cutoff:1000,q:1}
 assert(filtered(fx,100,rate)>.99);assert(filtered(fx,10000,rate)<.011)
 fx.mode='high'
 assert(filtered(fx,100,rate)<.011);assert(filtered(fx,10000,rate)>.99)
 fx.mode='band'
 near(filtered(fx,1000,rate),1,1e-6)
 fx.mode='notch'
 assert(filtered(fx,1000,rate)<1e-6)
 fx.mode='low';fx.q=6
 near(filtered(fx,1000,rate),6,.001)
 const eq:Equalizer={...defaults.eq,cutoff:1000,q:.71,boost:6}
 near(filtered(eq,1000,rate),10**.3,.0001)
 eq.mode='highShelf'
 assert(filtered(eq,10000,rate)>1.99);near(filtered(eq,100,rate),1,.00035)
 eq.mode='lowShelf';eq.boost=-9
 near(filtered(eq,100,rate),10**(-.45),.00035);near(filtered(eq,10000,rate),1,.00035)
 const f=new FilterState()
 for(let j=0;j<800;j++){
  L.fill(0);L[0]=.1;R.fill(.04)
  f.process(L,R,128,rate,fx,j%2?20:20000,j%3?.5:16,1)
  assert(L.every(x=>Number.isFinite(x)&&Math.abs(x)<10)&&R.every(x=>Number.isFinite(x)&&Math.abs(x)<10))
 }
}
console.log('✓ measured LP/BP/HP/notch, Q, ±EQ gain, shelves and extreme cutoff modulation at 44.1/48/96 kHz')
{
 const delay={...defaults.delay,wet:1,feedback:.5,damping:20000}
 for(const rate of [44100,48000,96000]){
  const line=new TimeState(),l=new Float32Array(rate),r=l.slice()
  l[0]=r[0]=1
  line.process(l,r,l.length,rate,delay,250,.5,20000,1)
  const t=rate/4
  near(l[t],1);near(r[t],0);near(l[2*t],0);assert(r[2*t]>.35);assert(l[3*t]>.12)
  assert(l.slice(0,t).every(x=>!x))
  line.reset();l.fill(0);r.fill(0)
  line.process(l,r,l.length,rate,delay,250,.5,20000,1)
  assert(l.every(x=>!x)&&r.every(x=>!x)&&!line.ringing)
 }
 const c=new TimeState()
 const x=new Float32Array(sr),y=x.slice()
 for(let i=0;i<sr;i++)x[i]=y[i]=Math.sin(i*.07)
 c.process(x,y,sr,sr,defaults.chorus,.7,6,.5,.5)
 assert.notDeepEqual(x,y)
 assert(x.every(v=>Math.abs(v)<=1)&&y.every(v=>Math.abs(v)<=1))
 console.log('✓ impulse 250 / 500 / 750 ms alternating sides, cleared feedback, stereo chorus')
}
function wireFX(p:Patch,kind:Processor['kind'],from='osc',target='out'){
 const g=p.groups[0],d=ensureGrid(g),n=addUnit(g,kind,0,0)
 d.links=d.links.filter(l=>l.from!==from||l.to!==target)
 connectGrid(d,from,n.id,'audio')
 connectGrid(d,n.id,target,'audio')
 return n
}
const ping=()=>{
 const p=makePatch('echo','sine',1),g=p.groups[0]
 g.env={a:.003,d:.01,s:1,r:.012}
 const node=wireFX(p,'delay')
 Object.assign(node.fx!,{time:180,wet:.5,damping:9000,feedback:.32})
 return {p,g,node}
}
const peak=(x:Float32Array,a=0,b=x.length)=>x.subarray(a,b).reduce((m,v)=>Math.max(m,Math.abs(v)),0)
{
 const {p,g,node}=ping()
 const expected=renderOffline(p,null,sr,69,.04)
 assert(expected.L.length>sr*1.4&&expected.L.length<sr*2.5)
 assert(peak(expected.L,4000,8100)===0)
 assert(peak(expected.L,8700,10000)>.01)
 assert(peak(expected.R,17400,18500)>.003)
 assert(!peak(expected.L,-500))
 assert.equal(renderOffline(p,null,sr,69,.04,false).L.length,1920)
 const e=new Engine(compile(p,sr),null,sr)
 assert(e.noteOn(1,69,.86))
 for(let i=0;i<expected.L.length;i+=128){
  if(i===1920)e.noteOff(1)
  if(i===4096){
   assert.equal(e.count,1)
   const next=structuredClone(p)
   addUnit(next.groups[0],'macro',300,200)
   assert(e.update(compile(next,sr),null))
  }
  e.render(L,R)
  for(let k=0;k<128&&k+i<expected.L.length;k++){
   near(expected.L[i+k],L[k],2e-7);near(expected.R[i+k],R[k],2e-7)
  }
 }
 assert.equal(e.count,0)
 assert(e.noteOn(2,60,.8))
 for(let i=0;i<10;i++)e.render(L,R)
 e.panic()
 for(let i=0;i<100;i++){e.render(L,R);assert.equal(peak(L)+peak(R),0)}
 node.on=false
 const dry=renderOffline(p,null,sr,69,.04)
 node.on=true;(node.fx as Delay).wet=0
 assert.deepEqual(renderOffline(p,null,sr,69,.04),dry)
 node.on=true;Object.assign(node.fx!,{wet:1,feedback:0})
 const n2=wireFX(p,'delay',node.id)
 Object.assign(n2.fx!,{wet:1,time:320,feedback:0})
 const serial=renderOffline(p,null,sr,69,.04)
 assert(peak(serial.L,24000,25000)>.01);assert.equal(peak(serial.L,0,23999),0)
 const bus=group('return')
 g.output=false;p.groups.push(bus)
 bus.grid={nodes:[unit('receive',0,0,'in'),unit('delay',300,0,'echo'),unit('out',600,0,'out')],links:[]}
 connectGrid(bus.grid,'in','echo','audio');connectGrid(bus.grid,'echo','out','audio')
 Object.assign(bus.grid.nodes[1].fx!,{wet:1,time:100,feedback:0})
 const link=route(g.id,bus.id,'audio');link.depth=0;p.routes.push(link)
 const sent=renderOffline(p,null,sr,69,.04)
 assert(peak(sent.L,28800,29800)>.002);assert.equal(peak(sent.L,0,28799),0)
 console.log('✓ live/offline echo match, inaudible gaps, topology migration, panic, bypass, serial + cross-group release')
}
{
 for(const [kind,ports] of [
  ['svf',['cutoff','resonance','wet']],
  ['eq',['cutoff','resonance','boost']],
  ['chorus',['rate','depth','spread','wet']],
  ['delay',['time','feedback','damping','wet']]
 ] as const){
  const p=makePatch('cv','saw',16),g=p.groups[0],u=wireFX(p,kind)
  if(u.fx?.kind==='delay')u.fx.time=60
  const ctl=addUnit(g,'constant',0,0)
  const render=()=>renderOffline(p,null,sr,57,.19,false)
  const baseline=render()
  for(const port of ports){
   const cable=connectGrid(g.grid!,ctl.id,u.id,port)
   if(port==='wet'||port==='damping')cable.depth*=-1
   const mod=render()
   assert.notDeepEqual(mod,baseline,kind+' '+port+' CV has no effect')
   cable.depth=0
  }
  u.on=false
  const dry=render(),direct=makePatch('cv','saw',16)
  assert.deepEqual(dry,renderOffline(direct,null,sr,57,.19,false))
  u.on=true
  assert.deepEqual(render(),baseline)
  assert.deepEqual(unpack(pack(p,clip)).patch,p)
  const live=engine(p,57)
  for(let i=0;i<80;i++)live.render(L,R)
  const next=structuredClone(p)
  addUnit(next.groups[0],'gate',0,100)
  const compare=engine(p,57)
  for(let i=0;i<80;i++)compare.render(L,R)
  live.update(compile(next,sr),null)
  const a=L.slice(),b=R.slice()
  for(let i=0;i<90;i++){
   live.render(a,b);compare.render(L,R)
   assert.deepEqual(a,L);assert.deepEqual(b,R)
  }
 }
 console.log('✓ all 14 audio-effect control ports, sample-identical bypass and live history across rewires')
}
{
 const {p,node}=ping()
 const e=engine(p)
 for(let j=1;j<15;j++)e.render(L,R)
 e.noteOff(1)
 for(let j=0;j<18;j++)e.render(L,R)
 const next=structuredClone(p)
 next.quality=4
 const fx=next.groups[0].grid!.nodes.find(u=>u.id===node.id)!.fx as Delay
 fx.time=340;fx.feedback=0
 e.update(compile(next,sr),null)
 let late=0
 for(let j=0;j<200;j++){
  e.render(L,R)
  if(j>85)late=Math.max(late,peak(L))
 }
 assert(late>.01);assert.equal(e.count,0)
 const moving=ping()
 moving.g.lfo.rate=4
 connectGrid(moving.g.grid!,'lfo',moving.node.id,'time').depth=8
 const movingVoice=engine(moving.p)
 for(let j=0;j<14;j++)movingVoice.render(L,R)
 movingVoice.noteOff(1)
 for(let j=0;j<2000&&movingVoice.count;j++)movingVoice.render(L,R)
 assert.equal(movingVoice.count,0,'moving delay must release even with an always-on LFO')
 const many=ping()
 many.p.voices=0
 Object.assign(many.node.fx!,{time:15,feedback:0})
 const pool=new Engine(compile(many.p,sr),null,sr)
 for(let i=0;i<24;i++)assert(pool.noteOn(i,45))
 pool.render(L,R);assert.equal(pool.count,24)
 for(let i=0;i<24;i++)pool.noteOff(i)
 for(let j=0;j<50;j++)pool.render(L,R)
 assert.equal(pool.count,0);assert(pool.current.voices.length<24)
 for(let i=0;i<32;i++)assert(pool.noteOn(i,50))
 assert.equal(pool.count,32)
 console.log('✓ longer in-flight delay during 1× → 4×, idle buffer reclamation, pool regrowth')
}
