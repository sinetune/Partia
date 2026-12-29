import {Engine} from '../dsp/engine'
import type {Plan} from '../dsp/graph'
import type {Bank} from '../dsp/model'
import {readVisual} from './visual'

/** One ordered stream per worker, with its own voice states and graph crossfades. */
self.onmessage=({data:init})=>{
 const port=init.port as MessagePort
 let e:Engine|undefined,bank:Bank|null=null
 const ids=new Set<number>(),alive=new Set<number>()
 const visual=new Float32Array(2048*3),probe=new Float32Array(256)
 let group='',unit='',ms=0,frames=0,load=0
 port.onmessage=({data:m})=>{
  try{
   if(m.type==='set'){
    if(m.bank!==undefined)bank=m.bank
    const plan:Plan=m.plan
    // The mixer owns the global limit. A per-worker quota can reject a valid
    // retrigger when other workers still have long releases.
    plan.voices=0
    if(!e)e=new Engine(plan,bank,init.rate,init.simd,false,m.lfoSession)
    else if(!e.update(plan,bank))throw Error('无法保留当前声部')
   }else if(m.type==='probe'){group=m.group;unit=m.unit}
   else if(m.type==='kill'){e?.panic();ids.clear();ms=frames=load=0}
   else if(e){
    switch(m.type){
     case 'on':
      if(e.noteOn(m.id,m.note,m.velocity))ids.add(m.id)
      else port.postMessage({type:'busy',id:m.id})
      break
     case 'off':e.noteOff(m.id,.024);break
     case 'seek':e.seek(m.value);break
     case 'bend':e.bend=m.value;break
     case 'render':{
      const data=m.data as Float32Array,size=data.length/2
      const start=performance.now()
      e.render(data.subarray(0,size),data.subarray(size),true)
      ms+=performance.now()-start;frames+=size
      if(frames>=init.rate*.5){load=ms*.001*init.rate/frames;ms=frames=0}
      const meter=e.meter()
      const ended:number[]=[]
      let newest=-1
      alive.clear()
      for(const v of e.current.voices)if(v.active){alive.add(v.id);newest=Math.max(newest,v.id)}
      for(const id of ids)if(!alive.has(id)){ended.push(id);ids.delete(id)}
      const scope=m.scope&&meter.notes?readVisual(e,group,unit,visual,probe):undefined
      port.postMessage({type:'block',seq:m.seq,epoch:m.epoch,data,meter,ended,newest,load,scope},[data.buffer])
     }
    }
   }
  }catch(error){port.postMessage({type:'error',message:String(error)})}
 }
}
