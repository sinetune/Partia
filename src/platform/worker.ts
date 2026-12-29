import {analyze,pair,type Analysis} from '../dsp/analysis'
import {makeClip} from '../dsp/material'
import {pack,unpack} from '../dsp/file'
import {renderOffline} from '../dsp/offline'
import {WaveFile} from 'wavefile'
import type {Clip,Patch} from '../dsp/model'
const cache=new Map<string,Analysis>()
const send=(x:any,tf:Transferable[]=[]) => (self as unknown as Worker).postMessage(x,tf)
self.onmessage=({data:m})=>{
 const id=m.id
 try{
  if(m.type==='save'){
   const file=pack(m.patch,m.clip);send({id,file},[file.buffer]);return
  }
  if(m.type==='open'){
   const {clip,patch}=unpack(m.file)
   send({id,clip,patch},[clip.pcm.buffer]);return
  }
  if(m.type==='material'){
   const clip:Clip=m.clip||makeClip(m.key)
   const token=m.token
   let model=cache.get(token)
   if(!model){
    model=analyze(clip)
    if(cache.size>=4)cache.delete(cache.keys().next().value!)
    cache.set(token,model)
   }
   const ref=m.auto&&model.estimated!==null?model.estimated:m.ref
   const bank=pair(model,m.partials,ref)
   bank.token=token;bank.noise=bank.noise.slice()
   send({id,clip,bank,ref,estimate:model.estimated,detected:model.traces.length},[bank.amp.buffer,bank.freq.buffer,bank.noise.buffer,clip.pcm.buffer])
   return
  }
  if(m.type==='render'){
   const p:Patch=m.patch
   const {L,R}=renderOffline(p,m.bank,m.sr,m.midi,m.hold,m.tail,m.simd,(v)=>send({id,progress:v}))
   if(!m.wav){send({id,L,R},[L.buffer,R.buffer]);return}
   const file=new WaveFile()
   const quantize=(x:Float32Array)=>Int32Array.from(x,v=>Math.round(v*8388607))
   file.fromScratch(2,m.sr,'24',[quantize(L),quantize(R)])
   const bytes=file.toBuffer()
   send({id,bytes},[bytes.buffer]);return
  }
 }catch(e){send({id,error:e instanceof Error?e.message:'处理失败'})}
}
