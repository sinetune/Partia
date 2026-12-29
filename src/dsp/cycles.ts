import {ifft} from 'fourier-transform'
import {clamp,dbToGain,TAU,type Patch} from './model'
import {unitLfo,type Step} from './grid'
import type {Layer} from './graph'
import {periodic} from './wave-read'
import type {Cell} from './cells'

export interface CyclePlan {
 amplitudes:number[];initial:number[];pan:number;active:number
 harmonics:number[];tuning:number;top:number[];size:number[];start:number[]
 rows:number[];stride:number;data:Float32Array
}

// A stable ratio need not be an integer relative to the played key.
// Example: 1, 1.5, 2 share the basis 0.5. Require integer coordinates to
// floating-point precision, never retune the patch to fit an approximate grid.
function commonBase(p:Patch,l:Layer){
 let low=Infinity,high=0
 for(const slot of l.slots){
  const x=p.partials[slot].ratio
  if(!(x>0&&Number.isFinite(x)))return 0
  low=Math.min(low,x);high=Math.max(high,x)
 }
 for(let h=1;h<=512&&h*high<=512*low*(1+1e-14);h++){
  const base=low/h
  if(l.slots.every(i=>{
   const n=p.partials[i].ratio/base
   return Math.abs(n-Math.round(n))<=Number.EPSILON*8*n
  }))return base
 }
 return 0
}
// Use the last table for a node when a patch edit doesn't alter its spectrum.
const previous=new WeakMap<Step['u'],{key:string;plan:CyclePlan}>()

/** The cache is optional. Only collapse a path whose shape is known at
 * compile time. Keeping all the original cells makes a live fallback safe. */
export function cycleReason(p:Patch,l:Layer,s:Step){
 const input=s.inputs.partial?.[0],source=input&&l.program.steps[input.src]
 if(!source||source.u.kind!=='source'||!source.u.on||l.source>=0)return '需要直接连接本组 A 分音源'
 if(!l.ids.length)return '本组没有分音'
 if(l.inputs||l.tapped||s.inputs.pm||s.inputs.am||s.inputs.rm||s.inputs.fm)return '音频速率路由需要逐分音运算'
 if(s.stack!.lanes.some(v=>v.offset||v.ratios))return '当前失谐会改变整数倍关系'
 if(s.inputs.pitch||s.inputs.gain||s.inputs.pan||source.inputs.pitch||source.inputs.gain||source.inputs.pan||
    source.inputs.morph||l.mods.some(v=>['morph','pitch','gain','pan'].includes(v.r.target)))
  return '分音源或振荡器含动态控制'
 for(const f of s.inputs.amp??[]){
  const u=l.program.steps[f.src].u
  if(u.kind==='lfo'&&unitLfo(l.g,u).step)return '逐根振幅调制需要独立运算'
 }
 if(!commonBase(p,l))return '无法在 512 阶内找到共同基频'
 return ''
}
export function prepareCycles(p:Patch,l:Layer,s:Step):CyclePlan|undefined{
 if(cycleReason(p,l,s))return
 const src=l.program.steps[s.inputs.partial![0].src].u
 const base=commonBase(p,l)
 const tuning=base*2**((l.g.tune+l.g.cents/100+src.value)/12)*2**(s.u.value/12)
 if(!(tuning>0&&Number.isFinite(tuning)))return
 const bins=l.slots.map(i=>p.partials[i]),harmonics=bins.map(x=>Math.round(x.ratio/base))
 const key=JSON.stringify([bins,tuning,l.g.pan,s.u.pan,s.u.trim,s.u.unison])
 const last=previous.get(s.u)
 if(last?.key===key)return last.plan
 const maximum=Math.max(...harmonics),top:number[]=[],size:number[]=[],start:number[]=[]
 let stride=0
 // Several prefix lengths per octave leave a short transition band to
 // the original guard. Table size grows with the highest represented bin.
 for(let h=8;;h*=2){
  for(const limit of [h,1.5*h]){
   if(limit>=maximum)break
   top.push(limit)
  }
  if(h*1.5>=maximum)break
 }
 top.push(maximum)
 for(const h of top){
  const n=2**Math.ceil(Math.log2(Math.max(1024,64*h)))
  size.push(n);start.push(stride);stride+=n
 }
 const voices=s.stack!.lanes
 const phases=voices.map(v=>bins.map((b,j)=>b.phase/360+(v.phase?v.phase[j]:v.angle)))
 const distinct:number[][]=[]
 const rows=phases.map(ph=>{
  const index=distinct.findIndex(prev=>prev.every((v,j)=>v===ph[j]))
  if(index>=0)return index
  distinct.push(ph);return distinct.length-1
 })
 const data=new Float32Array(stride*distinct.length)
 const gain=dbToGain(clamp(s.u.trim,-96,42))
 for(const [row,ph] of distinct.entries())for(const [b,limit] of top.entries()){
  const n=size[b],re=new Float64Array(n/2+1),im=re.slice()
  for(let j=0;j<bins.length;j++){
   const h=harmonics[j]
   if(h>limit)continue
   const a=clamp(bins[j].amp*gain,0,6)*n/2
   re[h]+=a*Math.sin(ph[j]*TAU);im[h]-=a*Math.cos(ph[j]*TAU)
  }
  data.set(ifft(re,im),row*stride+start[b])
 }
 const amplitudes=bins.map(b=>clamp(b.amp*gain,0,6)),initial=bins.map(b=>b.phase/360)
 const active=amplitudes.filter(a=>a>0).length*voices.filter(v=>v.gain>0).length
 const plan={harmonics,tuning,top,size,start,rows,stride,data,amplitudes,initial,active,pan:l.g.pan+s.u.pan}
 previous.set(s.u,{key,plan})
 return plan
}

// Fully cached banks only need per-bin histories on transition or UI refresh.
export function syncCycles(c:Cell,s:Step,time:number,visual=false){
 if(!c.cycleFull||!s.cycles)return
 const plan=s.cycles,lanes=s.stack!.lanes
 for(let k=0;k<(visual?1:lanes.length);k++){
  const lane=lanes[k],base=c.cycleRoot*plan.tuning*lane.ratio
  const pan=clamp(plan.pan+lane.pan,-1,1),angle=(1+pan)*Math.PI/4
  const lg=pan===1?0:Math.cos(angle),rg=Math.sin(angle)
  for(let j=0;j<c.bins;j++){
   const ix=k*c.bins+j,f=base*plan.harmonics[j],a=c.cycleGain*lane.gain*plan.amplitudes[j]
   c.freq[ix]=f;c.amp[ix]=Math.abs(a)<1e-8?0:a;c.phase[ix]=(time*f)%1
   c.phaseAdj[ix]=plan.initial[j]+(lane.phase?lane.phase[j]:lane.angle)
   c.panL[ix]=lg;c.panR[ix]=rg
  }
 }
 if(!visual)c.cycleFull=false
}

// Non-covered bins retain the original high-frequency guard.
export function renderCycles(plan:CyclePlan,c:Cell,s:Step,root:number,age:number,pan:number,
  level:number,kAmp:number,rate:number,count:number,left:Float32Array,right:Float32Array){
 const last=c.cycleGain,end=last+(level-last)*kAmp,step=(end-last)/count
 const lanes=s.stack!.lanes
 let used=0,full=true
 for(let k=0;k<lanes.length;k++){
  const lane=lanes[k],freq=root*plan.tuning*lane.ratio
  let b=plan.top.length-1
  while(b>=0&&freq*plan.top[b]>rate*.43)b--
  if(b!==plan.top.length-1||freq<18)full=false
  if(b<0||freq<18){c.covered[k]=0;continue}
  const offset=plan.stride*plan.rows[k]+plan.start[b],size=plan.size[b]
  c.covered[k]=plan.top[b];used++
  const p=clamp(pan+lane.pan,-1,1),pa=(1+p)*Math.PI/4
  const gl=(p===1?0:Math.cos(pa))*lane.gain,gr=Math.sin(pa)*lane.gain
  const delta=freq/rate
  let phase=(age*freq)%1,v=last
  for(let t=0;t<count;t++){
   const sample=v*periodic(plan.data,offset,size,phase)
   left[t]+=sample*gl;right[t]+=sample*gr
   phase+=delta;v+=step
  }
 }
 c.cycleGain=end;c.cycleFull=full
 return used
}
