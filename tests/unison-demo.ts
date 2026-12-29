// Matched single notes for the Unison controls. No additional factory preset.
import {writeFileSync} from 'node:fs'
import wave from 'wavefile'
import {preset} from '../src/dsp/presets'
import {renderOffline} from '../src/dsp/offline'
import {pack} from '../src/dsp/file'
import {makeClip} from '../src/dsp/material'
import {defaultSeed,unisonModes} from '../src/dsp/unison'
const sr=48000,slot=sr*3
const left=new Int32Array(slot*6),right=left.slice()
for(const [i,mode] of [...unisonModes,'manual' as const].entries()){
 const p=preset(13),u=p.groups[0].grid!.nodes.find(n=>n.kind==='osc')!.unison!
 if(mode==='manual'){
  p.name='Five Voices'
  u.mode='blurred'
  u.seed=(defaultSeed*25173+13849)&65535
  u.hz=4.5
  u.voices=[{cents:-18.75,hz:-7.25},{},{pan:-.35},{phase:22.5},{gain:-4.2}]
  writeFileSync('docs/Five Voices.partia',pack(p,makeClip('alloy')))
 }else u.mode=mode
 const {L,R}=renderOffline(p,null,sr,45,2.06,true)
 let peak=0
 if(L.length>slot)throw Error('Tail exceeds comparison slot')
 for(let j=0;j<L.length;j++){
  peak=Math.max(peak,Math.abs(L[j]),Math.abs(R[j]))
  left[i*slot+j]=Math.round(L[j]*8388607)
  right[i*slot+j]=Math.round(R[j]*8388607)
 }
 if(!(peak>0&&peak<1))throw Error('Invalid comparison level')
 console.log(i*3+' s',mode,peak.toFixed(4))
}
const out=new wave.WaveFile()
out.fromScratch(2,sr,'24',[left,right])
writeFileSync('docs/unison-010.wav',out.toBuffer())
