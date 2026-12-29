import assert from 'node:assert/strict'
import fs from 'node:fs'
import wave from 'wavefile'
import {preset} from '../src/dsp/presets'
import {renderOffline} from '../src/dsp/offline'

// Recreate the edits in tests/processors.mjs independently of the UI and WAV writer.
const p=preset(16)
for(const {fx} of p.groups[0].grid!.nodes){
 if(fx?.kind==='delay')Object.assign(fx,{time:320,feedback:.35,pingPong:false})
 if(fx?.kind==='chorus')fx.spread=.25
}
const {L,R}=renderOffline(p,null,48000,p.ref,3,true)
for(const name of ['chrome','edge']){
 const file=fs.readFileSync('qa/'+name+'/tail.wav')
 const wav=new wave.WaveFile(file)
 const samples=wav.getSamples(true)
 assert.equal(samples.length,2*L.length)
 let worst=0
 for(let i=0;i<L.length;i++)worst=Math.max(worst,Math.abs(samples[2*i]-Math.round(L[i]*8388607)),Math.abs(samples[2*i+1]-Math.round(R[i]*8388607)))
 assert(worst<=1,'browser export differs by '+worst+' quantization steps')
 console.log(name,L.length,'stereo frames, maximum error',worst,'24-bit steps')
}
