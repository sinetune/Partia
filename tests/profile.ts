import {Engine} from '../src/dsp/engine'
import {compile} from '../src/dsp/graph'
import {makeClip} from '../src/dsp/material'
import {preset,library} from '../src/dsp/presets'
import {pair,analyze} from '../src/dsp/analysis'
const samples=128,sr=48000,L=new Float32Array(samples),R=L.slice()
for(const k of [0,8,9,4,1,10,14,15,16]){
 const p=preset(k),b=pair(analyze(makeClip(library[k].clip)),p.partials,p.ref)
 const plan=compile(p,sr,false)
 const e=new Engine(plan,b,sr)
 for(let j=0;j<8;j++)e.noteOn(j,45+j*2)
 const bench=()=>{const start=performance.now();for(let j=0;j<350;j++)e.render(L,R);return (performance.now()-start)/350}
 bench()
 const rs=[bench(),bench(),bench()].sort((a,b)=>a-b)
 console.log(JSON.stringify({name:p.name,voices:e.count,kiBPerVoice:Math.ceil(plan.bytesPerVoice/1024),osc:e.meter().oscillators,ms:+rs[1].toFixed(4),load:+(rs[1]*sr/(10*samples)).toFixed(1)}))
}
