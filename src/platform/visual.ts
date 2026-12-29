import type {Engine} from '../dsp/engine'
import {syncCycles} from '../dsp/cycles'
export function readVisual(e:Engine,probeGroup:string,probeUnit:string,visual:Float32Array,probe:Float32Array){
   let index=0
   let view:Float32Array|undefined
   let settings:Float32Array|undefined
   if(e.count){
    let order=-1
    for(let k=0;k<e.current.voices.length;k++){
     const v=e.current.voices[k]
     if(v.active&&v.order>order){order=v.order;index=k}
    }
    if(probeUnit){
     const i=e.plan.layers.findIndex(l=>l.g.id===probeGroup&&l.g.active)
     if(i>=0){
      const program=e.plan.layers[i].program
      const j=program.steps.findIndex(s=>s.u.id===probeUnit)
      if(j>=0){
       const c=e.current.voices[index].states[i].cells[j]
       if(program.steps[j].u.on)settings=c.settings
       view=probe;view.fill(0)
       if(c.left.length){
        view.set(c.left,0);view.set(c.right,128)
       }else if(c.amp.length){
        for(let k=0;k<Math.min(256,c.amp.length);k++)view[k]=c.amp[k]
       }else view[0]=c.cv
      }
     }
    }
    let pos=0
    const voice=e.current.voices[index]
    for(let i=0;i<voice.states.length;i++){
     const st=voice.states[i],program=e.plan.layers[i].program
     if(program.tap>=0&&st.cells[program.tap].cycleFull)syncCycles(st.cells[program.tap],program.steps[program.tap],voice.age,true)
     for(let h=0;h<st.freq.length;h++){
      visual[pos++]=st.freq[h];visual[pos++]=st.amp[h];visual[pos++]=st.phase[h]
     }
    }
   }
   return {visual,view,settings,group:probeGroup,unit:probeUnit}
}
