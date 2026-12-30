import {writeFileSync} from 'node:fs'
import wave from 'wavefile'
import {makePatch} from '../src/dsp/model'
import {unit,connectGrid,type Grid} from '../src/dsp/grid'
import {makeClip} from '../src/dsp/material'
import {pack} from '../src/dsp/file'
import {renderOffline} from '../src/dsp/offline'

// One isolated A2 per setting. Use the same waveform, envelope and gain
// throughout so both the new pitches and the level compensation are audible.
const p=makePatch('Chord Study','saw',16),g=p.groups[0]
p.ref=45;p.level=-9;p.noise=0
g.name='和弦化';g.env={a:.018,d:.45,s:.57,r:.34}
const chord=unit('chord',290,0,'chord')
const grid:Grid={nodes:[unit('source',0,0,'source'),chord,unit('env',286,239,'env'),
 unit('osc',580,0,'osc'),unit('out',869,54,'out')],links:[]}
g.grid=grid
connectGrid(grid,'source','chord','partial')
connectGrid(grid,'chord','osc','partial')
connectGrid(grid,'chord','out','partial')
connectGrid(grid,'env','osc','amp')
connectGrid(grid,'osc','out','audio')
const sr=48000,slot=sr*2
const output=[new Int32Array(slot*3),new Int32Array(slot*3)]
for(const [index,mode] of (['dry','stack','snap'] as const).entries()){
 chord.on=mode!=='dry'
 chord.fx={kind:'chord',mode:mode==='snap'?'snap':'stack',intervals:[0,3,7,10],wet:1}
 if(mode==='snap'){chord.fx.tonic=9;chord.fx.scale=[0,3,7,10]}
 if(mode==='stack')writeFileSync('docs/Chord Study.partia',pack(p,makeClip('test')))
 const {L,R}=renderOffline(p,null,sr,p.ref,1.5,true)
 let peak=0
 for(const [channel,data] of [L,R].entries())for(let i=0;i<data.length;i++){
  peak=Math.max(peak,Math.abs(data[i]))
  output[channel][slot*index+i]=Math.round(data[i]*8388607)
 }
 if(!(peak>.001&&peak<1&&L.length<slot))throw Error('Unexpected output')
 console.log(index*2+'s',mode,'peak',peak.toFixed(4))
}
const file=new wave.WaveFile()
file.fromScratch(2,sr,'24',output)
writeFileSync('docs/chord-study.wav',file.toBuffer())
