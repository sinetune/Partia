// Exercise the public plugin ABIs with the same compiled test patch and MIDI
// chord as the scalar renderer. Reuse the built factory's B data, no analysis.
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {inflateSync,deflateSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import type {Patch} from '../../src/dsp/model'
import {compile} from '../../src/dsp/graph'
import {Engine} from '../../src/dsp/engine'
import {program,unpackMaterial,type Snapshot} from '../../src/dsp/plugin-wire'
export function compareChord(p:Patch,folder:string,formats=['vst3','clap']){
 const dir=resolve('qa',folder),cwd=resolve('work/native/out')
 mkdirSync(dir,{recursive:true})
 // Morph Check has 16 partials like Chord Study. Wide Saw has 64.
 const factory=readFileSync('work/native/generated/'+(p.partials.length===16?'factory7.bin':'factory13.bin'))
 const {material}=JSON.parse(inflateSync(factory.subarray(8)).toString()) as Snapshot
 const {bank}=unpackMaterial(material)
 assert.equal(bank.stride,p.partials.length+1,'Test material does not match the patch partial count')
 const plan=compile(p,48000,false)
 const snapshot={...program(p,-1,plan),material}
 const raw=Buffer.from(JSON.stringify(snapshot)),header=Buffer.alloc(8)
 header.write('PAN1');header.writeUInt32LE(raw.length,4)
 const state=resolve(dir,'chord.bin')
 writeFileSync(state,Buffer.concat([header,deflateSync(raw)]))
 for(const format of formats){
  const capture=resolve(dir,format+'.pcm')
  execFileSync(resolve(cwd,'partia_test_host.exe'),[format,'chord',state,capture],{cwd,stdio:'inherit',windowsHide:true})
  const data=readFileSync(capture)
  assert.equal(data.length,320*256*4)
  const engine=new Engine(plan,bank,48000)
  for(let k=0;k<8;k++)engine.noteOn(k+1,45+2*k,format==='clap'?.4:Math.fround(.4))
  const L=new Float32Array(128),R=L.slice()
  let delta=0
  for(let i=0;i<320;i++){
   engine.render(L,R)
   for(const [side,buf] of [L,R].entries())for(let t=0;t<128;t++){
    delta=Math.max(delta,Math.abs(buf[t]-data.readFloatLE(4*(256*i+128*side+t))))
   }
  }
  console.log(format,folder,'vs scalar TS, maximum absolute difference',delta)
  assert(delta<2e-6)
 }
}
