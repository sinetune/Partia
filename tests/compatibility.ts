import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {analyze,pair} from '../src/dsp/analysis'
import {renderOffline} from '../src/dsp/offline'
import {makeClip} from '../src/dsp/material'
import {preset,library} from '../src/dsp/presets'
import {pack,unpack} from '../src/dsp/file'

// Generated once from 0.7.0 on Windows x64, Node 26.13.1. No reference audio
// is needed in the distribution. Compare little-endian float32 L then R.
const refs=JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-07.json',import.meta.url),'utf8'))
for(const [i,ref] of refs.entries()){
 const p=preset(i),clip=makeClip(library[i].clip)
 const bank=pair(analyze(clip),p.partials,p.ref)
 const {L,R}=renderOffline(p,bank,48000,p.ref,.47,true)
 const digest=createHash('sha256').update(L).update(R).digest('hex')
 assert.equal(L.length,ref.frames,p.name)
 assert.equal(digest,ref.sha256,p.name+' differs from 0.7.0 reference PCM')
 console.log('✓ 0.7 PCM',p.name,L.length,'stereo frames')
}
for(const path of process.argv.slice(2)){
 const file=fs.readFileSync(path),{patch:p,clip}=unpack(file)
 const fresh=unpack(pack(p,clip))
 const bank=pair(analyze(clip),p.partials,p.ref)
 const a=renderOffline(p,bank,48000,p.ref,.32,true)
 const b=renderOffline(fresh.patch,bank,48000,p.ref,.32,true)
 assert.deepEqual(a,b)
 assert(a.L.some(x=>Math.abs(x)>.00001))
 console.log('✓',file.subarray(0,4).toString(),p.name,p.voices,'voices read and re-saved',a.L.length,'frames')
}
