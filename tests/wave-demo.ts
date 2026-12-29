import {writeFileSync,mkdirSync} from 'node:fs'
import wave from 'wavefile'
import {pack} from '../src/dsp/file'
import {renderOffline} from '../src/dsp/offline'
import {makeClip} from '../src/dsp/material'
import {cycleSaw,waveMotion} from './wave-examples'
import {bake,waveFrames} from '../src/dsp/wave-build'
import {exportWave} from '../src/dsp/wave-file'
import {defaultWave} from '../src/dsp/wave-read'

const cycle=cycleSaw(),motion=waveMotion(),clip=makeClip('alloy')
const scan=waveMotion(),main=scan.groups[0].grid!.nodes[0]
scan.name='Fold Atlas'
main.wave=bake({...defaultWave,source:'triangle',spectral:'smear',depth:.57,warp:'fold',amount:.8},'sweep')
main.wave.position=.5
const grid=scan.groups[0].grid!
grid.links=grid.links.filter(l=>l.port==='amp'||l.port==='frame'||l.port==='audio')
grid.nodes=grid.nodes.filter(n=>n.id!=='mod')
mkdirSync('qa/wavetable',{recursive:true})
writeFileSync('docs/Fold Atlas.wav',exportWave(waveFrames(main.wave)))
const rate=48000,slot=4*rate
const L=new Int32Array(3*slot),R=L.slice()
for(const [i,p] of [cycle,motion,scan].entries()){
 writeFileSync('docs/'+p.name+'.partia',pack(p,clip))
 const note=renderOffline(p,null,rate,45,3,true)
 let peak=0
 for(let t=0;t<note.L.length;t++){
  peak=Math.max(peak,Math.abs(note.L[t]),Math.abs(note.R[t]))
  L[slot*i+t]=Math.round(note.L[t]*8388607)
  R[slot*i+t]=Math.round(note.R[t]*8388607)
 }
 if(!(peak>.001&&peak<1&&note.L.length<slot))throw Error('Invalid test tone')
 console.log(i*4+' s',p.name,'peak',peak.toFixed(5))
}
const wav=new wave.WaveFile()
wav.fromScratch(2,rate,'24',[L,R])
writeFileSync('docs/wavetable-011.wav',wav.toBuffer())
