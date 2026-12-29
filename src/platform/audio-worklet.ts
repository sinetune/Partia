import {readVisual} from './visual'
import {ParallelMixer} from './parallel'
import {Engine} from '../dsp/engine'
import type {Bank} from '../dsp/model'
class PartiaProcessor extends AudioWorkletProcessor{
 pool?:ParallelMixer
 engine?:Engine
 simd?:WebAssembly.Module
 bank:Bank|null=null
 elapsed=0
 ticks=0
 ms=0
 measured=0
 // Reuse the same telemetry buffer. Structured clone copies it only at meter rate.
 visual=new Float32Array(2048*3)
 probeGroup='';probeUnit='';probe=new Float32Array(256)
 constructor(o:any){
  super(o)
  this.simd=o.processorOptions?.simd
  this.port.onmessage=({data:m})=>{
   try {
    if(m.type==='pool'){
     this.pool?.dispose();this.engine=undefined
     this.measured=this.ms=this.ticks=0
     this.pool=m.ports.length?new ParallelMixer(m.ports,this.port,sampleRate,m.depth):undefined
     return
    }
    if(this.pool){this.pool.command(m);return}
    if(m.type==='probe'){this.probeGroup=m.group;this.probeUnit=m.unit}
    else if(m.type==='set'){
     if(m.bank!==undefined)this.bank=m.bank
     if(!this.engine)this.engine=new Engine(m.plan,this.bank,sampleRate,this.simd,false,m.lfoSession)
     else this.engine.update(m.plan,this.bank)
    }else if(m.type==='on'){
     if(!this.engine?.noteOn(m.id,m.note,m.velocity))this.port.postMessage({type:'busy',id:m.id})
    }else if(m.type==='seek')this.engine?.seek(m.value)
    // Do not count worklet startup delays towards the minimum live note duration.
    else if(m.type==='off')this.engine?.noteOff(m.id,.024)
    else if(m.type==='kill')this.engine?.panic()
    else if(m.type==='bend'&&this.engine)this.engine.bend=m.value
   }catch(e){this.port.postMessage({type:'error',message:String(e)})}
  }
 }
 process(_:Float32Array[][],outputs:Float32Array[][]){
  const out=outputs[0],e=this.engine
  if(this.pool){this.pool.process(out[0],out[1]);return true}
  if(!e||out.length<2)return true
  const start=Date.now()
  e.render(out[0],out[1])
  const dur=Date.now()-start
  this.ms+=Math.max(0,dur);this.ticks+=out[0].length
  if(this.ticks>sampleRate*.75){
   this.measured=this.ms*.001*sampleRate/this.ticks;this.ms=0;this.ticks=0
  }
  this.elapsed+=out[0].length
  if(this.elapsed>=sampleRate/24){
   this.elapsed=0
   const meter=e.meter()
   const scope=meter.notes?readVisual(e,this.probeGroup,this.probeUnit,this.visual,this.probe):undefined
   this.port.postMessage({type:'meter',meter,...scope,load:this.measured,capacity:e.plan.voices})
  }
  return true
 }
}
registerProcessor('partia-v4',PartiaProcessor)
