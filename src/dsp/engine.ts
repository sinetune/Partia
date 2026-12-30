import {type Group,type Bank,type Patch,type LFO, type Target, type Op,clamp,dbToGain,hz,OPS,TAU} from './model'
import {type Layer,type Plan,type Incoming} from './graph'
import {Q,Decimator,softLimit,sine,envelope,released,lfoVal,mixAmp,mixFreq,harmonicGuard, smooth} from './math'
import {DenseMixer,AudioRoute,denseKernels} from './router'
import {Cell,cv,modBus,partialOp,sweep,sumAudio,audioEffect} from './cells'
import {unitLfo,unitEnv} from './grid'
import {waveBand,readWave} from './wave-read'
import {renderCycles,syncCycles} from './cycles'
import {freshSeed,mix32} from './random'
import {applyChord} from './chord'

type Kernel = (DenseMixer|undefined)[][]
type SteadyAdd=(count:number,x:number,y:number,m:number,amp:number,delta:number,left:number,right:number)=>void
function oscillatorKernel(module?:WebAssembly.Module){
 if(!module)return
 const ex=new WebAssembly.Instance(module).exports
 if(!ex.steady)return
 const mem=(ex.memory as WebAssembly.Memory).buffer
 return {add:ex.steady as SteadyAdd,left:new Float32Array(mem,0,Q),right:new Float32Array(mem,Q*4,Q)}
}
type OscillatorKernel=ReturnType<typeof oscillatorKernel>
function buf(n=0){return new Float32Array(n)}
function targetRate(p:Patch,t:number,seed:number){return p.master.active?lfoVal(p.master,t*p.master.rate+p.master.phase/360,seed):0}
function frameFor(b:Bank,x:number){return clamp(b.origin+clamp(x)*b.step,0,b.frames-1.0001)}
function newPhase(x:number){return x-Math.floor(x)}
function gateMix(x:number){return Math.abs(x)<1e-8?0:x}
class LayerState {
 cells:Cell[]
 freq:Float64Array;amp:Float64Array;phase:Float64Array
 dataF:Float64Array;dataA:Float64Array;dataP:Float64Array
 dataWeights:Float64Array
 signal:Float32Array;unit:Float32Array
 fm:Float32Array;pm:Float32Array;am:Float32Array;rm:Float32Array
 localFM=buf(Q);localPM=buf(Q);localAM=buf(Q);localRM=buf(Q)
 waveL:Float32Array;waveR:Float32Array
 links:AudioRoute[]
 env=0;lfoClock=0;lastPeak=0;mixOut=0;started=false
 lastLeft=0;lastRight=0;follower=0
 constructor(layer:Layer){
  const n=layer.ids.length,{program}=layer
  this.cells=program.steps.map(s=>new Cell(s.u,n,layer.g.id,s.rows))
  const bus=this.cells[program.bus],view=this.cells[program.tap]
  this.waveL=bus.left;this.waveR=bus.right
  this.freq=view?.freq.subarray(0,n)??new Float64Array(n)
  this.amp=view?.amp.subarray(0,n)??new Float64Array(n)
  this.phase=view?.phase.subarray(0,n)??new Float64Array(n)
  const rows=program.steps[program.bus].rows
  this.dataWeights=new Float64Array(rows)
  this.dataF=new Float64Array(n*rows);this.dataA=new Float64Array(n*rows);this.dataP=new Float64Array(n*rows)
  this.signal=buf(layer.tapped?n*Q:0);this.unit=buf(layer.tapped?n*Q:0)
  const len=layer.inputs?n*Q:0
  this.fm=buf(len);this.pm=buf(len);this.am=buf(len);this.rm=buf(len)
  this.links=layer.sends.map(()=>new AudioRoute())
 }
 reset(id:number){
  for(let i=0;i<this.cells.length;i++)this.cells[i].reset(id)
  this.dataA.fill(0);this.dataF.fill(0);this.dataP.fill(0)
  this.env=this.lfoClock=this.lastPeak=this.mixOut=this.follower=0
  this.lastLeft=this.lastRight=0;this.started=false
  for(const s of this.links){s.ready=false;s.depth=0}
 }
 adopt(old:LayerState,layer:Layer,oldLayer:Layer){
  this.env=old.env;this.lfoClock=old.lfoClock;this.follower=old.follower
  this.lastLeft=old.lastLeft;this.lastRight=old.lastRight;this.mixOut=old.mixOut;this.started=old.started
  for(let i=0;i<this.cells.length;i++){
   const u=layer.program.steps[i].u
   const k=oldLayer.program.steps.findIndex(s=>s.u.id===u.id&&s.u.kind===u.kind)
   if(k>=0)this.cells[i].adopt(old.cells[k],layer.ids,oldLayer.ids)
  }
 }
}
class Voice {
 states:LayerState[]
 id=0;note=0;velocity=.8;age=0;offAge=-1;active=false;pos=0;rand=0
 pitch=0;targetPitch=0;ended=false
 releaseAt=0
 oscCount=0
 noteSeed=0;order=0
 constructor(plan:Plan,readonly session:number){this.states=plan.layers.map(l=>new LayerState(l))}
 restoreCycles(plan:Plan){
  for(let i=0;i<this.states.length;i++){
   const {cells}=this.states[i]
   for(let h=0;h<cells.length;h++){
    const c=cells[h]
    if(c.cycleFull)syncCycles(c,plan.layers[i].program.steps[h],this.age)
    if(c.cycleRoot>0)c.cycleRoot=-1
   }
  }
 }
 trigger(id:number,note:number,vel:number,p:Patch,seed:number){
  this.noteSeed=seed
  this.releaseAt=0;this.id=id;this.note=note;this.velocity=vel;this.age=0;this.offAge=-1;this.pos=p.position
  this.active=true;this.ended=false;this.rand=2*newPhase(Math.sin(id*61.15)*8173)-1
  this.pitch=this.targetPitch=note
  for(let i=0;i<this.states.length;i++)this.states[i].reset(id*37+i)
 }
 release(minAge=0){
  if(this.offAge>=0||!this.active)return
  if(this.age<minAge){this.releaseAt=minAge;return}
  this.releaseAt=0
  this.offAge=0
  for(const s of this.states)for(const c of s.cells)c.release=c.env
 }
 adopt(v:Voice,plan:Plan,old:Plan){
  this.noteSeed=v.noteSeed;this.order=v.order
  this.releaseAt=v.releaseAt;this.id=v.id;this.note=v.note;this.velocity=v.velocity;this.age=v.age;this.offAge=v.offAge
  this.active=v.active;this.pos=v.pos;this.rand=v.rand;this.pitch=v.pitch;this.targetPitch=v.targetPitch;this.ended=v.ended
  for(let i=0;i<plan.layers.length;i++){
   const k=old.layers.findIndex(l=>l.g.id===plan.layers[i].g.id)
   if(k>=0)this.states[i].adopt(v.states[k],plan.layers[i],old.layers[k])
  }
 }
 source(link:Incoming,p:Patch,t:number,slot:number){
  const x=link.r,st=this.states[link.src],phase=slot*x.step/360
  switch(x.controls){
   case 'random':return this.rand
   case 'env':return link.controlIndex!>=0?st.cells[link.controlIndex!].cv:0
   case 'velocity':return this.velocity
   case 'key':return clamp((this.note-60)/48,-1,1)
   case 'macro':return p.macro
   case 'follower':return st.follower
   case 'master':return lfoVal(p.master,t*p.master.rate+p.master.phase/360-phase,this.session)
   default:{
    if(!(link.controlIndex!>=0))return 0
    const l=link.sourceLfo
    const cell=st.cells[link.controlIndex!]
    return lfoVal(l,cell.clock+l.phase/360-phase,cell.lfoSeed)
   }
  }
 }
 mod(layer:Layer,p:Patch,t:number,k:number,target:Target,object=''){
  let amount=0
  for(let j=0;j<layer.mods.length;j++){
   const link=layer.mods[j],r=link.r
   if(r.target!==target||(target==='module'&&r.module!==object)||(target==='index'&&r.path&&r.path!==object))continue
   amount+=r.depth*this.source(link,p,t,k)
  }
  return amount
 }
 // Calculates an entire bank at the control boundary, interpolating oscillator
 // parameters sample by sample. All per-partial and modulation arrays are pooled.
 render(plan:Plan,bank:Bank|null,rate:number,t:number,count:number,masterL:Float32Array,masterR:Float32Array,kernels:Kernel,bend:number,oscillator:OscillatorKernel){
  if(this.releaseAt&&this.age>=this.releaseAt)this.release()
  const p=plan.patch,dt=count/rate,elapsed=this.age+dt
  const root=hz(this.pitch+bend)
  this.oscCount=0
  const timeBefore=this.pos
  if(bank&&!p.frozen&&p.speed!==0){
   let x=this.pos+dt*p.speed/bank.duration
   if(x>1||x<0){
    if(p.loop)x=newPhase(x)
    else {x=clamp(x);this.ended=true}
   }else this.ended=false
   this.pos=x
  }
  let sounding=false
  // A downstream VCA can keep a carrier alive through release. Stop exciting
  // the chain once all envelopes have finished, then drain its DSP state.
  const drain=plan.hasTail&&this.offAge>=Math.max(.007,plan.release)
  // Resolve envelopes before other groups read them, even across control-only links.
  for(let i=0;i<plan.layers.length;i++){
   const layer=plan.layers[i],st=this.states[i],{steps,control,primaryEnv,release}=layer.program
   if(this.offAge<0||this.offAge<=release+.012)sounding=true
   for(let j=0;j<control;j++){
    const u=steps[j].u
    if(u.kind!=='env'||steps[j].inputs.trigger)continue
    const c=st.cells[j],env=unitEnv(layer.g,u)
    c.env=this.offAge<0?envelope(env,elapsed):released(env,this.offAge+dt,c.release)
    c.cv=u.on?c.env:0
   }
   st.env=primaryEnv<0?0:st.cells[primaryEnv].cv
  }
  for(let i=0;i<plan.layers.length;i++){
   const layer=plan.layers[i],st=this.states[i],g=layer.g,{steps,control,primaryLfo}=layer.program,cells=st.cells
   for(let j=0;j<control;j++){
    const {u,inputs}=steps[j],c=cells[j]
    if(!u.on){c.cv=0;continue}
    switch(u.kind){
     case 'env':{
      if(!inputs.trigger)break
      const env=unitEnv(g,u)
      const high=this.offAge<0&&cv(inputs.trigger,cells,steps,g)>.5
      if(high!==c.high){c.high=high;c.timer=0;c.start=c.env}
      c.timer+=dt
      if(high){
       const a=Math.max(.003,env.a)
       c.env=c.timer<a?c.start+(1-c.start)*c.timer/a:envelope(env,c.timer)
      }else c.env=released(env,c.timer,c.start)
      c.cv=c.env
      break
     }
     case 'lfo':{
      const o=unitLfo(g,u)
      if(!st.started&&!o.retrigger)c.clock=t*o.rate
      const high=cv(inputs.trigger,cells,steps,g)>.5
      if(high&&!c.high){c.clock=0;c.gateCount++}
      c.high=high
      const delta=(j===primaryLfo?this.mod(layer,p,t,0,'rate'):0)+cv(inputs.rate,cells,steps,g)
      c.clock+=dt*clamp(o.rate+delta,0,50)
      if(o.shape==='random'){
       const seed=o.retrigger||o.once||c.gateCount?this.noteSeed:this.session
       c.lfoSeed=mix32((seed^c.lfoStream)+Math.imul(c.gateCount,0x85ebca6b))
      }
      c.cv=lfoVal(o,c.clock+o.phase/360,c.lfoSeed)
      break
     }
     case 'velocity':c.cv=this.velocity;break
     case 'key':c.cv=clamp((this.note-60)/48,-1,1);break
     case 'random':c.cv=this.rand;break
     case 'macro':c.cv=p.macro;break
     case 'gate':c.cv=+(this.offAge<0);break
     case 'constant':c.cv=u.value;break
     case 'math':c.cv=clamp(cv(inputs.a,cells,steps,g)*cv(inputs.b,cells,steps,g,0,1)+cv(inputs.add,cells,steps,g)+u.value,-16,16);break
    }
   }
   st.lfoClock=primaryLfo<0?0:cells[primaryLfo].clock
  }
  let anySolo=false
  for(const layer of plan.layers)if(layer.g.solo&&layer.g.active)anySolo=true
  const master=p.master.active?targetRate(p,t,this.session)*p.master.depth:0
  for(let i=0;i<plan.layers.length;i++){
   const layer=plan.layers[i],g=layer.g,st=this.states[i],left=st.waveL,right=st.waveR
   left.fill(0);right.fill(0)
   if(!g.active){
    st.signal.fill(0);st.unit.fill(0);st.dataF.fill(0);st.dataA.fill(0)
    st.mixOut=0;st.lastPeak=st.follower=0;continue
   }
   const src=layer.source>=0?this.states[layer.source]:null
   const {program}=layer,{steps}=program,cells=st.cells
   const globalMorph=g.follow?p.morph+master:g.morph
   const at=g.posOffset+timeBefore
   const modBase=this.mod(layer,p,t,0,'position')
   const baseTune=g.tune+g.cents/100
   const n=layer.ids.length
   const reqPan=clamp(g.pan,-1,1)
   const {fm,pm,am,rm}=st
   let hasFM=false,hasPM=false,hasAM=false,hasRM=false
   for(let j=0;j<layer.sends.length;j++){
    const l=layer.sends[j],r=l.r,u=this.states[l.src]
    if(!plan.layers[l.src].g.active)continue
    let dest:Float32Array
    if(r.kind==='rm'){dest=rm;if(!hasRM)rm.fill(1);hasRM=true}
    else if(r.kind==='pm'){dest=pm;if(!hasPM)pm.fill(0);hasPM=true}
    else if(r.kind==='fm'){dest=fm;if(!hasFM)fm.fill(0);hasFM=true}
    else {dest=am;if(!hasAM)am.fill(0);hasAM=true}
    const scale=1+this.mod(layer,p,t,0,'index',r.id)+cv(steps[program.bus].inputs.index,cells,steps,g)
    st.links[j].process(l,r.unit?u.unit:u.signal,dest,count,clamp(scale,-4,4),kernels[i][j])
   }
   // Run topologically sorted processing nodes. Disconnected inputs are silent.
   const gate=+(this.offAge<0)
   st.unit.fill(0);st.signal.fill(0)
   for(let h=program.control;h<steps.length;h++){
    const step=steps[h],{u,op,inputs}=step,c=cells[h]
    const partial=inputs.partial?cells[inputs.partial[0].src]:undefined
    if(u.kind==='source'){
     const position=at+modBase+cv(inputs.position,cells,steps,g)
     const frame=c.frame=bank?frameFor(bank,position):0
     const fIndex=Math.floor(frame),frac=frame-fIndex
     c.amount=clamp(globalMorph+cv(inputs.morph,cells,steps,g)+this.mod(layer,p,t,0,'morph'))
     if(src)c.weights.set(src.dataWeights)
     for(let j=0;j<c.bins;j++){
      const id=j<n?j:j%n
      const slot=layer.slots[id],part=p.partials[slot],rank=layer.ranks[id]
      const av=clamp(globalMorph+cv(inputs.morph,cells,steps,g,rank)+this.mod(layer,p,t,rank,'morph'))
      let freq=part.ratio*root,amp=part.amp,phase=part.phase/360
      if(src){
       const k=layer.inherited![id]+Math.floor(j/n)*plan.layers[layer.source].ids.length
       freq=src.dataF[k];amp=src.dataA[k];phase=src.dataP[k]
      }else if(bank&&av>0){
       const idx=fIndex*bank.stride+slot+1,idx2=idx+bank.stride
       const x=bank.freq[idx],y=bank.freq[idx2]
       const b=x&&y?x+(y-x)*frac:x||y
       const a=this.ended?0:bank.amp[idx]+(bank.amp[idx2]-bank.amp[idx])*frac
       if(b>0)freq=part.amp>0?mixFreq(freq,b*root,av):b*root
       amp=mixAmp(amp,a,av)
      }
      const pitch=baseTune+u.value+(this.mod(layer,p,t,rank,'pitch')+cv(inputs.pitch,cells,steps,g,rank))/100
      if(pitch!==0)freq*=2**(pitch/12)
      c.freq[j]=u.on?freq:0;c.amp[j]=u.on?amp:0;c.phase[j]=phase
      c.panL[j]=reqPan+cv(inputs.pan,cells,steps,g,rank)+this.mod(layer,p,t,rank,'pan')
      c.gain[j]=cv(inputs.gain,cells,steps,g,rank)+this.mod(layer,p,t,rank,'gain')
     }
     if(!u.on)c.amount=0
    }else if(op||u.fx?.kind==='phaser'||u.fx?.kind==='chord'){
     if(!partial){c.freq.fill(0);c.amp.fill(0);c.amount=0;continue}
     if(u.on&&u.fx?.kind==='chord'){
      const wet=clamp(u.fx.wet+cv(inputs.wet,cells,steps,g))
      applyChord(c,partial,u.fx,step.chordRatios!,root,wet)
      c.settings![0]=wet;c.settings![1]=step.rows
      continue
     }
     c.frame=partial.frame;c.amount=partial.amount
     c.weights.set(partial.weights)
     c.freq.set(partial.freq);c.amp.set(partial.amp);c.phase.set(partial.phase)
     c.panL.set(partial.panL);c.gain.set(partial.gain)
     if(u.fx?.kind==='phaser'){sweep(c,u.fx,step,cells,steps,g,layer.ids,dt);continue}
     if(!op?.on)continue
     const def=OPS[op.kind]
     for(let j=0;j<c.bins;j++){
      const id=j<n?j:j%n,rank=layer.ranks[id]
      const offset=this.mod(layer,p,t,rank,'module',op.id)+cv(inputs.amount,cells,steps,g,rank)
      const v=offset?clamp(op.value+offset*(def.max-def.min),def.min,def.max):op.value
      partialOp(c,j,op,v,root,this.age,layer.ids[id])
     }
    }else if(u.kind==='out'){
     sumAudio(c,inputs.audio,cells,count)
     if(partial){
      st.dataWeights.set(partial.weights)
      for(let j=0;j<partial.bins;j++){
       const f=partial.freq[j],gain=partial.gain[j]
       const valid=Number.isFinite(f)&&f>0
       st.dataF[j]=valid?Math.min(f,rate*32):0
       st.dataA[j]=valid?clamp(partial.amp[j]*(gain?dbToGain(clamp(gain,-96,42)):1),0,6):0
       st.dataP[j]=partial.phase[j]
      }
     }else{st.dataF.fill(0);st.dataA.fill(0);st.dataP.fill(0)}
    }else if(u.kind==='receive'){
     c.left.fill(0);c.right.fill(0)
     if(u.on)for(const a of layer.audio){
      const other=this.states[a.src],k=dbToGain(a.r.depth)*dbToGain(g.receiveDb+u.trim)
      for(let j=0;j<count;j++){c.left[j]+=other.waveL[j]*k;c.right[j]+=other.waveR[j]*k}
     }
    }else if(u.kind==='residue'){
     c.left.fill(0);c.right.fill(0)
     if(u.on&&bank&&!src&&partial){
      const volume=drain?0:cv(inputs.amp,cells,steps,g,0,step.sustain?1:gate)
      const level=this.ended||!n?0:g.noise*p.noise*Math.sqrt(partial.amount)*volume*this.velocity*dbToGain(clamp(u.trim+cv(inputs.gain,cells,steps,g),-96,24))
      c.noise!.add(bank,partial.frame,level,root/hz(p.ref)*2**(baseTune/12),rate,c.left,c.right,reqPan,count)
     }
    }else if(u.kind==='osc'||u.kind==='tone'){
     const tone=u.kind==='tone'
     if(!u.on||(!partial&&!tone)){c.left.fill(0);c.right.fill(0);c.amp.fill(0);c.cycleRoot=-1;continue}
     const tapped=h===program.tap&&layer.tapped
     const lm=modBus(st.localFM,inputs.fm,cells,count),lp=modBus(st.localPM,inputs.pm,cells,count)
     const la=modBus(st.localAM,inputs.am,cells,count),lr=modBus(st.localRM,inputs.rm,cells,count,true)
     const lanes=step.stack!.lanes,voices=lanes.length
     const plain=!tapped&&!lm&&!lp&&!la&&!lr&&(tone||!(hasFM||hasPM||hasAM||hasRM))
     // One shared scratch block per renderer, preserving the accumulation
     // order even when only some partials can take the SIMD path.
     const bankWT=step.waveBank,spec=u.wave
     // Printed cycles have their mean removed at build time. Live phase
     // distortion can introduce a moving DC offset, tracked per subvoice.
     const dcRate=bankWT&&bankWT.live!=='off'?1-Math.exp(-TAU*8/rate):0
     const fast=plain&&!bankWT&&count>=16&&!(count&3)?oscillator:undefined
     const left=fast?fast.left:c.left,right=fast?fast.right:c.right
     left.fill(0);right.fill(0)
     const kAmp=1-Math.exp(-dt/.00125),kFreq=1-Math.exp(-dt/.001)
     const bins=c.bins
     const pos=spec?clamp(spec.position+cv(inputs.frame,cells,steps,g)):0
     const depth=spec?clamp(spec.depth+cv(inputs.spectrum,cells,steps,g)):0
     const amount=spec?clamp(spec.amount+cv(inputs.warp,cells,steps,g)):0
     if(!c.waveReady){c.framePos=pos;c.depth=depth;c.warp=amount}
     const settings=c.settings!
     settings[0]=pos;settings[1]=depth;settings[2]=amount;settings[3]=0;settings[4]=tone?1:0
     const cycles=step.cycles
     if(cycles&&plain&&partial&&partial.amount===0&&(this.age===0||c.cycleRoot===root)){
      const volume=drain?0:clamp(cv(inputs.amp,cells,steps,g,0,step.sustain?1:gate),0,4)
      c.cycleRoot=root
      settings[3]=renderCycles(cycles,c,step,root,this.age,reqPan+u.pan,volume*this.velocity,kAmp,rate,count,left,right)
      if(c.cycleFull){
       if(c.cycleGain>=1e-8)this.oscCount+=cycles.active
       if(fast){c.left.set(left);c.right.set(right)}
       continue
      }
     }else if(!tone){
      if(c.cycleFull)syncCycles(c,step,this.age)
      c.cycleRoot=-1;c.covered.fill(0)
     }
     for(let j=0;j<bins;j++){
      const id=tone?0:j<n?j:j%n,rank=tone?0:layer.ranks[id]
      const rowWeight=partial&&bins>n?partial.weights[Math.floor(j/n)]:1
      let freq=partial?partial.freq[j]:root*2**(baseTune/12),amp=partial?partial.amp[j]:1
      const initial=partial?partial.phase[j]:0
      const detune=u.value+cv(inputs.pitch,cells,steps,g,rank)/100
      if(detune)freq*=2**(detune/12)
      if(!Number.isFinite(freq)||freq<=0){freq=0;amp=0}
      freq=Math.min(freq,rate*32)
      const gain=(partial?partial.gain[j]:0)+u.trim+cv(inputs.gain,cells,steps,g,rank)
      amp=clamp(amp*(gain?dbToGain(clamp(gain,-96,42)):1),0,6)
      const f0=freq,a0=amp,basePan=(partial?partial.panL[j]:reqPan)+u.pan+cv(inputs.pan,cells,steps,g,rank)
      const volume=drain?0:clamp(cv(inputs.amp,cells,steps,g,rank,step.sustain?1:gate),0,4)
      for(let copy=0;copy<voices;copy++){
       const ix=j+copy*bins,lane=lanes[copy]
       freq=f0?Math.max(0,f0*(lane.ratios?lane.ratios[id]:lane.ratio)+lane.offset):0
       const safe=harmonicGuard(freq,rate)
       amp=a0*(safe*volume*this.velocity)*lane.gain
       const phase=initial+(lane.phase?lane.phase[id]:lane.angle)
       let lg=lane.left,rg=lane.right
       if(basePan!==0){
        const pan=clamp(basePan+lane.pan,-1,1),pa=(1+pan)*Math.PI/4
        lg=pan===1?0:Math.cos(pa);rg=Math.sin(pa)
       }
       const base=id*Q
       if(c.freq[ix]===0&&c.amp[ix]===0){
        c.freq[ix]=freq;c.panL[ix]=lg;c.panR[ix]=rg;c.phaseAdj[ix]=phase
       }
       const lastF=c.freq[ix],lastA=c.amp[ix]
       const endA=gateMix(lastA+(amp-lastA)*kAmp)
       const endF=lastF===0||lastA===0?freq:lastF+(freq-lastF)*kFreq
       let adj=c.phaseAdj[ix],ph=c.phase[ix]
       const adjDelta=phase-adj-Math.round(phase-adj)
       c.phaseAdj[ix]=adj+adjDelta;c.freq[ix]=endF;c.amp[ix]=endA
       // Do not cull a modulator just because its direct output is silent.
       if(!tapped&&lastA===0&&endA===0){
        c.phase[ix]=newPhase(ph+(lastF+endF)*.5*dt);continue
       }
       if(endA>0||tapped)this.oscCount++
       if(cycles&&cycles.harmonics[j]<=c.covered[copy]){
        c.phase[ix]=newPhase(ph+lastF/rate*count)
        c.panL[ix]=lg;c.panR[ix]=rg
        continue
       }
       let inc=lastF/rate,v=lastA,pl=c.panL[ix],pr=c.panR[ix]
       const df=(endF-lastF)/(rate*count),da=(endA-lastA)/count,dp=adjDelta/count,dl=(lg-pl)/count,dr=(rg-pr)/count
       if(bankWT||c.lastBank){
        let dc=c.waveDC![copy]
        const prior=c.lastBank,change=c.waveReady&&prior!==bankWT
        const startBand=bankWT?waveBand(lastF,rate,bankWT.live,c.warp):0
        const endBand=bankWT?waveBand(endF,rate,bankWT.live,amount):0
        const priorBand=change&&prior?waveBand(lastF,rate,prior.live,c.warp):0
        for(let s=0;s<count;s++){
         const t=s/count,phase=ph+adj+(lp?st.localPM[s]:0)
         let w=bankWT?readWave(bankWT,phase,startBand+(endBand-startBand)*t,
          c.framePos+(pos-c.framePos)*t,c.depth+(depth-c.depth)*t,c.warp+(amount-c.warp)*t):sine(phase)
         if(change){
          const before=prior?readWave(prior,phase,priorBand,c.framePos,c.depth,c.warp):sine(phase)
          w=before+(w-before)*t
         }
         if(dcRate){dc+=(w-dc)*dcRate;w-=dc}
         const val=v*w*(1+(la?st.localAM[s]:0))*(lr?st.localRM[s]:1)
         left[s]+=val*pl;right[s]+=val*pr
         ph+=inc+(lm?st.localFM[s]/rate:0);ph-=Math.floor(ph)
         inc+=df;v+=da;pl+=dl;pr+=dr;adj+=dp
        }
        c.waveDC![copy]=dcRate?dc:0
       }else if(plain&&Math.abs(df)<1e-16){
        // Exact-frequency sine recurrence. Restart from phase every quantum to bound drift.
        const step=(inc+dp)*TAU,theta=(ph+adj)*TAU,mul=2*Math.cos(step)
        let a=Math.sin(theta-step),b=Math.sin(theta)
        if(fast&&dl===0&&dr===0)fast.add(count,a,b,mul,v,da,pl,pr)
        else if(dl===0&&dr===0){
         // Two consecutive samples share the same gains. Keep the exact
         // operation order and handle uneven host segments as well.
         let s=0
         for(;s+1<count;s+=2){
          a=mul*b-a
          const first=v*b,second=(v+=da)*a
          b=mul*a-b;v+=da
          left[s]+=first*pl;right[s]+=first*pr
          left[s+1]+=second*pl;right[s+1]+=second*pr
         }
         if(s<count){const val=v*b;left[s]+=val*pl;right[s]+=val*pr}
        }else for(let s=0;s<count;s++){
          const val=v*b,z=mul*b-a
          left[s]+=val*pl;right[s]+=val*pr
          a=b;b=z;v+=da;pl+=dl;pr+=dr
         }
        ph=newPhase(ph+inc*count+df*count*(count-1)*.5)
       }else if(plain){
        for(let s=0;s<count;s++){
         const val=v*sine(ph+adj)
         left[s]+=val*pl;right[s]+=val*pr
         ph+=inc;inc+=df;v+=da;pl+=dl;pr+=dr;adj+=dp
        }
        ph=newPhase(ph)
       }else for(let s=0;s<count;s++){
        const k=base+s
        const w=sine(ph+adj+(!tone&&hasPM?pm[k]:0)+(lp?st.localPM[s]:0))*(1+(!tone&&hasAM?am[k]:0)+(la?st.localAM[s]:0))*(!tone&&hasRM?rm[k]:1)*(lr?st.localRM[s]:1)
        const val=v*w
        if(tapped){st.unit[k]+=w*safe*rowWeight/voices;st.signal[k]+=val}
        left[s]+=val*pl;right[s]+=val*pr
        ph+=inc+(!tone&&hasFM?fm[k]/rate:0)+(lm?st.localFM[s]/rate:0);ph-=Math.floor(ph)
        inc+=df;v+=da;pl+=dl;pr+=dr;adj+=dp
       }
       c.phase[ix]=ph;c.panL[ix]=lg;c.panR[ix]=rg
      }
     }
     if(fast){c.left.set(left);c.right.set(right)}
     if(tone){c.lastBank=bankWT;c.framePos=pos;c.depth=depth;c.warp=amount;c.waveReady=true}
    }else{
     audioEffect(c,step,cells,steps,g,count,rate)
     if(step.tail&&(c.filter?.ringing||c.line?.ringing))sounding=true
    }
   }
   let dry=st.mixOut,gL=st.lastLeft,gR=st.lastRight
   const on=+(g.output&&!g.mute&&(!anySolo||g.solo)),inc=(on-dry)/count
   const gain=dbToGain(g.gain),dl=(gain-gL)/count,dr=(gain-gR)/count
   let pk=0
   for(let s=0;s<count;s++){
    dry+=inc;gL+=dl;gR+=dr
    left[s]*=gL;right[s]*=gR
    const l=left[s],r=right[s]
    pk=Math.max(pk,Math.abs(l),Math.abs(r))
    masterL[s]+=l*dry;masterR[s]+=r*dry
   }
   st.mixOut=on;st.lastLeft=st.lastRight=gain
   st.lastPeak=pk;st.follower=st.follower*.75+clamp(pk)*.25;st.started=true
  }
  this.age=elapsed
  if(this.offAge>=0)this.offAge+=dt
  if(!sounding)this.active=false
 }
}

/** Only idle slots are cached. Never apply the cache size to a sounding note. */
const idleCacheBytes=2*1024*1024
/** One independently renderable graph. Construct/update only at patch boundaries. */
class GraphRenderer {
 voices:Voice[]=[]
 scratchL=buf(Q);scratchR=buf(Q)
 kernels:Kernel
 oscillator:OscillatorKernel
 fir:Decimator|null
 gain=0;clock=0;peak=0;hot=false
 constructor(public plan:Plan,public bank:Bank|null,readonly rate:number,module:WebAssembly.Module|undefined,readonly offline:boolean,readonly session:number){
  this.kernels=plan.layers.map(l=>denseKernels(l.sends,module))
  this.oscillator=oscillatorKernel(module)
  this.fir=plan.patch.quality>1?new Decimator(plan.patch.quality):null
 }
 // Allocate only when a real note needs a slot, even for very large file values.
 acquire(){
  const idle=this.voices.find(v=>!v.active)
  if(idle)return idle
  const fresh=new Voice(this.plan,this.session)
  this.voices.push(fresh)
  return fresh
 }
 get count(){let n=0;for(let i=0;i<this.voices.length;i++)if(this.voices[i].active)n++;return n}
 update(next:Plan,bank:Bank|null){
  // A new patch can change the harmonic coefficients, even with identical
  // topology. Continue a held key from its true per-bin state until retrigger.
  for(const v of this.voices)if(v.active)v.restoreCycles(this.plan)
  if(next.patch.position!==this.plan.patch.position||bank?.token!==this.bank?.token||next.patch.frozen!==this.plan.patch.frozen||next.patch.loop!==this.plan.patch.loop){
   for(const v of this.voices){v.pos=next.patch.position;v.ended=false}
  }
  this.plan=next;this.bank=bank
  for(let i=0;i<this.kernels.length;i++){
   for(let j=0;j<this.kernels[i].length;j++){
    const k=this.kernels[i][j]
    if(k)k.update(next.layers[i].sends[j].matrix!.dense!)
   }
  }
 }
 adopt(other:GraphRenderer){
  this.clock=other.clock;this.gain=other.gain
  // A smaller limit never steals sounding voices, including during structural edits.
  for(const v of other.voices)if(v.active){
   v.restoreCycles(other.plan)
   const next=new Voice(this.plan,this.session)
   next.adopt(v,this.plan,other.plan)
   if(other.bank?.token!==this.bank?.token||other.plan.patch.position!==this.plan.patch.position)next.pos=this.plan.patch.position
   this.voices.push(next)
  }
 }
 render(l:Float32Array,r:Float32Array,bend:number){
  const q=this.plan.patch.quality,rate=this.rate*q
  let off=0
  const L=this.scratchL,R=this.scratchR
  while(off<l.length){
   const n=Math.min(Q/q,l.length-off),samples=n*q
   L.fill(0);R.fill(0)
   let sounding=false
   for(let k=0;k<this.voices.length;k++){
    const v=this.voices[k]
    if(!v.active)continue
    v.render(this.plan,this.bank,rate,this.clock,samples,L,R,this.kernels,bend,this.oscillator)
    if(v.active)sounding=true
   }
   // Return excess delay/matrix buffers after the last release, even in workers
   // that will stop receiving render requests until the next chord.
   if(!sounding&&this.voices.length*this.plan.bytesPerVoice>idleCacheBytes){
    this.voices.length=Math.max(1,Math.floor(idleCacheBytes/this.plan.bytesPerVoice))
   }
   const goal=dbToGain(this.plan.patch.level)*.68,delta=(goal-this.gain)/samples
   for(let s=0;s<samples;s++){
    this.gain+=delta;L[s]*=this.gain;R[s]*=this.gain
   }
   if(this.fir)this.fir.down(L,R,n,l,r,off)
   else for(let i=0;i<n;i++){l[i+off]=L[i];r[i+off]=R[i]}
   off+=n;this.clock+=samples/rate
  }
 }
}
export type RandomTrace=Record<string,[seed:number,position:number]>
function tracePosition(o:LFO,clock:number){
 const t=clock+o.phase/360
 return o.once?0:o.smoothing?t:Math.floor(t)
}
export type Meter={notes:number;peakL:number;peakR:number;position:number;levels:Record<string,number>;oscillators:number;hot:boolean;note:number;held:number;amount:number;randomTrace?:RandomTrace}
export class Engine {
 current:GraphRenderer;prev:GraphRenderer|null=null
 fade=0;fadeLen=0
 out1=buf(Q);out2=buf(Q)
 bend=0;peakL=0;peakR=0;hot=false
 private serial=0
 constructor(plan:Plan,bank:Bank|null,readonly rate:number,readonly simd?:WebAssembly.Module,readonly offline=false,readonly session=freshSeed()){
  this.current=new GraphRenderer(plan,bank,rate,simd,offline,session)
 }
 get count(){return this.current.count}
 get plan(){return this.current.plan}
 update(plan:Plan,bank:Bank|null){
  const live=this.current
  if(live.plan.signature===plan.signature){
   live.update(plan,bank)
  } else {
   const next=new GraphRenderer(plan,bank,this.rate,this.simd,this.offline,this.session)
   if(live.count>0){
    next.adopt(live);this.prev=live;this.fadeLen=this.fade=Math.ceil(this.rate*.007)
   }else next.clock=live.clock
   this.current=next
  }
  return true
 }
 noteOn(id:number,note:number,velocity=.85){
  const g=this.current
  if(!Number.isFinite(note)||!Number.isFinite(velocity)||(!this.offline&&g.plan.voices>0&&this.count>=g.plan.voices))return false
  const v=g.acquire()
  v.order=++this.serial
  const seed=mix32(this.session+mix32(id)+Math.imul(v.order,0x9e3779b9))
  v.trigger(id,clamp(note,0,127),clamp(velocity),g.plan.patch,seed);return true
 }
 seek(pos:number){
  for(const v of this.current.voices){v.pos=clamp(pos);v.ended=false}
 }
 noteOff(id:number,minAge=0){
  for(const v of this.current.voices)if(v.active&&v.id===id)v.release(minAge)
  if(this.prev)for(const v of this.prev.voices)if(v.active&&v.id===id)v.release(minAge)
 }
 panic(){
  this.current.voices.length=0
  this.prev=null;this.fade=0;this.bend=0
  this.current.fir?.left.fill(0);this.current.fir?.right.fill(0)
 }
 render(l:Float32Array,r:Float32Array,preMaster=false){
  if(l.length!==r.length)throw Error('L/R block size mismatch')
  this.current.render(l,r,this.bend)
  if(this.prev&&this.fade>0){
   if(this.out1.length!==l.length){this.out1=buf(l.length);this.out2=buf(l.length)}
   this.prev.render(this.out1,this.out2,this.bend)
   for(let i=0;i<l.length&&this.fade>0;i++,this.fade--){
    const t=this.fade/this.fadeLen
    l[i]+=t*(this.out1[i]-l[i]);r[i]+=t*(this.out2[i]-r[i])
   }
   if(this.fade<=0)this.prev=null
  }
  if(preMaster)return
  for(let i=0;i<l.length;i++){
   if(Math.abs(l[i])>.86||Math.abs(r[i])>.86)this.hot=true
   l[i]=softLimit(l[i]);r[i]=softLimit(r[i])
   this.peakL=Math.max(this.peakL,Math.abs(l[i]));this.peakR=Math.max(this.peakR,Math.abs(r[i]))
  }
 }
 meter():Meter{
  let midi=-1,cursor=this.plan.patch.position,osc=0,held=0
  let latest:Voice|undefined,randomTrace:RandomTrace|undefined
  const levels:Record<string,number>={}
  for(const v of this.current.voices)if(v.active){
   if(!latest||v.order>latest.order){cursor=v.pos;midi=v.note;latest=v}
   if(v.offAge<0)held++
   osc+=v.oscCount
   for(let i=0;i<v.states.length;i++){
    const id=this.plan.layers[i].g.id
    levels[id]=Math.max(levels[id]||0,v.states[i].lastPeak)
   }
  }
  const p=this.plan.patch
  if(latest){
   if(p.master.active&&p.master.shape==='random')
    (randomTrace??={}).master=[this.session,tracePosition(p.master,this.current.clock*p.master.rate)]
   for(let i=0;i<this.plan.layers.length;i++){
    const {g,program}=this.plan.layers[i]
    for(let j=0;j<program.control;j++){
     const u=program.steps[j].u
     if(u.kind!=='lfo'||!u.on)continue
     const o=unitLfo(g,u),c=latest.states[i].cells[j]
     if(o.shape==='random')(randomTrace??={})[g.id+':'+u.id]=[c.lfoSeed,tracePosition(o,c.clock)]
    }
   }
  }
  const m={notes:this.count,peakL:this.peakL,peakR:this.peakR,position:cursor,levels,oscillators:osc,hot:this.hot,note:midi,held,amount:clamp(p.morph+p.master.depth*targetRate(p,this.current.clock,this.session)),randomTrace}
  this.peakL=this.peakR=0;this.hot=false
  return m
 }
}
