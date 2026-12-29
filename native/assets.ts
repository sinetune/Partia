import {library,preset} from '../src/dsp/presets'
import {analyze,pair,type Analysis} from '../src/dsp/analysis'
import {makeClip} from '../src/dsp/material'
import {type Clip,type ClipKey,type Patch} from '../src/dsp/model'
import {snapshot} from '../src/dsp/plugin-wire'
import {renderOffline} from '../src/dsp/offline'
import {zlibSync} from 'fflate'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

const dir=resolve('work/native/generated')
// Stabilize generated group/operator IDs in this isolated build process.
// Runtime edits still use the regular ID generator.
let seed=7901
Math.random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
mkdirSync(dir,{recursive:true})
const cache=new Map<string,[Clip,Analysis]>()
export function source(key:ClipKey){
 if(!cache.has(key)){
  const clip=makeClip(key)
  cache.set(key,[clip,analyze(clip)])
 }
 return cache.get(key)!
}
export function encode(p:Patch,i:number,key:ClipKey){
 const [clip,model]=source(key)
 const bank=pair(model,p.partials,p.ref)
 bank.token=key
 const state=snapshot(p,i,clip,bank)
 const json=Buffer.from(JSON.stringify(state))
 const head=Buffer.alloc(8)
 head.write('PAN1');head.writeUInt32LE(json.length,4)
 const packed=Buffer.concat([head,zlibSync(json,{level:3})])
 return {bank,packed}
}
const resources:string[]=[]
function resource(id:number,name:string){
 resources.push(id+' RCDATA "'+name+'"')
}
resource(101,'editor.html')
let manifest='#pragma once\nnamespace partia {\ninline constexpr const char *factoryNames[]={\n'
for(const [i,item] of library.entries()){
 const p=preset(i),{bank,packed}=encode(p,i,item.clip)
 writeFileSync(dir+'/factory'+i+'.bin',packed)
 resource(i+200,'factory'+i+'.bin')
 manifest+=JSON.stringify(p.name)+',\n'
 if(process.argv.includes('--oracle')){
  const {L,R}=renderOffline(p,bank,48000,p.ref,.47,true)
  writeFileSync(dir+'/oracle'+i+'.pcm',Buffer.concat([Buffer.from(L.buffer,0,L.byteLength),Buffer.from(R.buffer,0,R.byteLength)]))
 }
}
writeFileSync(dir+'/factory.hpp',manifest+'};\n}\n')
writeFileSync(dir+'/assets.rc',resources.join('\n')+'\n')
writeFileSync(dir+'/miniz_export.h','#define MINIZ_EXPORT\n')
console.log('Native factory resources:',library.length)
