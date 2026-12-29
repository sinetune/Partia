import {renderOffline} from '../src/dsp/offline'
import {analyze,pair} from '../src/dsp/analysis'
import {library,preset} from '../src/dsp/presets'
import {makeClip} from '../src/dsp/material'
import * as fs from 'node:fs'
import wave from 'wavefile'
fs.mkdirSync("qa",{recursive:true})
const sr=48000
const peak=(x:Float32Array)=>x.reduce((p,v)=>Math.max(p,Math.abs(v)),0)
const rms=(a:Float32Array)=>Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length)
const db=(x:number)=>Math.round(10*20*Math.log10(Math.max(.000001,x)))/10
function write(n:string,L:Float32Array,R:Float32Array){
 const w=new wave.WaveFile()
 const convert=(f:Float32Array)=>Int32Array.from(f,x=>Math.round(x*8388607))
 w.fromScratch(2,sr,'24',[convert(L),convert(R)])
 fs.writeFileSync('qa/'+n+'.wav',w.toBuffer())
}
type Pair=[Float32Array,Float32Array]
const segments:Pair[]=[],examples:Pair[]=[]
for(let i=0;i<library.length;i++){
 const p=preset(i),clip=makeClip(library[i].clip),bank=pair(analyze(clip),p.partials,p.ref)
 const {L,R}=renderOffline(p,bank,sr,p.ref,2.8,true)
 console.log(library[i].name,db(peak(L)),db(rms(L)),L.length)
 write('sound-'+i,L,R)
 if(i<=5)segments.push([L,R])
 if(i<=11&&p.groups.some(g=>g.grid))examples.push([L,R])
}
function join(name:string,segments:Pair[]){
 write(name,...([0,1].map(c=>{
 const sum=new Float32Array(segments.reduce((s,v)=>s+v[c].length+sr*.12,0))
 let offset=0
 for(const s of segments){sum.set(s[c],offset);offset+=s[c].length+sr*.12}
 return sum
}) as [Float32Array,Float32Array]))

}
join('all-examples',segments)
join('grid-examples',examples)
// Fixed A2 note, compare motion and unison independently with the same source.
const comparisons:Pair[]=[]
for(const i of [12,13])for(const enabled of [false,true]){
 const p=preset(i),d=p.groups[0].grid!
 if(!enabled){
  if(i===12)d.nodes.find(n=>n.kind==='lfo')!.on=false
  else d.nodes.find(n=>n.kind==='osc')!.unison!.count=1
 }
 const {L,R}=renderOffline(p,null,sr,p.ref,3.2,true)
 comparisons.push([L,R])
}
join('motion-unison',comparisons)
// Three paired single-note examples with the same envelopes, pitches and gain.
// New processors are bypassed on the first pass of each pair.
const effects:Pair[]=[]
for(const i of [14,15,16]){
 for(const enabled of [false,true]){
  const p=preset(i)
  for(const u of p.groups[0].grid!.nodes)if(u.fx)u.on=enabled
  const {L,R}=renderOffline(p,null,sr,p.ref,i===14?3.4:i===15?1.8:.55,true)
  const t=effects.reduce((s,pair)=>s+pair[0].length/sr+.12,0)
  console.log(t.toFixed(2)+' s',p.name,enabled?'FX':'dry','peak',db(peak(L)),'dBFS')
  effects.push([L,R])
 }
}
join('processors',effects)
