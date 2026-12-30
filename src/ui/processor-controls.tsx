import {clamp} from '../dsp/model'
import {response} from '../dsp/effects'
import {defaults,maskGain,type Processor} from '../dsp/processors'
import {useState} from 'preact/hooks'
import {NumberField,Slider,Select,Switch,pct,signed,round,useFrame,type NumberProps} from './controls'
import {S} from './studio'
import {ChordEditor,ChordPlot} from './chord-controls'

type Change=(values:Partial<Processor>)=>void
const frequencies={min:20,max:20000,step:1,unit:' Hz',log:true}
const fraction={min:0,max:1,step:.01,format:pct}
export function mainParam(fx:Processor,set:Change):NumberProps{
 switch(fx.kind){
  case 'chord':return {...fraction,label:fx.mode==='stack'?'叠加量':'吸附强度',value:fx.wet,init:1,format:pct,set:wet=>set({wet})}
  case 'phaser':return {...fraction,min:.01,label:'宽度',value:fx.width,init:defaults.phaser.width,set:width=>set({width})}
  case 'svf':case 'eq':return {...frequencies,label:fx.kind==='svf'?'截止频率':'均衡频率',value:fx.cutoff,init:defaults[fx.kind].cutoff,set:cutoff=>set({cutoff})}
  case 'chorus':return {label:'合唱深度',value:fx.depth,min:0,max:10,step:.01,unit:' ms',init:defaults.chorus.depth,set:depth=>set({depth})}
  case 'delay':return {label:'延迟时间',value:fx.time,min:1,max:1000,step:.1,unit:' ms',init:defaults.delay.time,set:time=>set({time})}
 }
}
function Row(p:NumberProps){
 return <div class="ge-control"><div class="row between"><span>{p.label}</span><NumberField {...p}/></div><Slider mini {...p}/></div>
}
export function ProcessorPanel({fx,set}:{fx:Processor;set:Change}){
 const main=mainParam(fx,set)
 return <div class={'ge-fx '+fx.kind}>
  {fx.kind==='chord'&&<>
   <ChordEditor fx={fx} set={set}/>
   <Row {...main}/>
  </>}
  {fx.kind==='phaser'&&<>
   <div class="row between"><b>扫描标尺</b><Select title="扫描标尺" value={fx.scale} options={[[ 'harmonic','谐波编号'],['hz','Hz'],['octave','八度']]} set={scale=>set({scale})}/></div>
   {fx.scale==='harmonic'?<Row label="凹口间距" min={1} max={128} step={.01} log unit=" H" value={fx.harmonic} init={6} set={harmonic=>set({harmonic})}/>:
    fx.scale==='hz'?<Row {...frequencies} label="凹口间距" min={10} value={fx.hz} init={660} set={hz=>set({hz})}/>:
    <Row label="凹口间距" min={.05} max={8} step={.01} log unit=" oct" value={fx.octave} init={1} set={octave=>set({octave})}/>}
   <Row {...main}/>
   <Row label="偏移" min={-1} max={1} step={.01} init={.5} value={fx.offset} unit=" 周" set={offset=>set({offset})}/>
   <Row label="扫描速度" min={-20} max={20} step={.01} init={.32} value={fx.speed} unit=" Hz" set={speed=>set({speed})}/>
   <div class="row fx-actions">
    <button class={'mini'+(fx.paused?' on':'')} aria-pressed={fx.paused} title="暂停或继续扫描时钟" onClick={()=>set({paused:!fx.paused})}>{fx.paused?'继续扫描':'暂停扫描'}</button>
    <button class={'mini'+(fx.reverse?' on':'')} aria-pressed={fx.reverse} title="反转合计扫描速度" onClick={()=>set({reverse:!fx.reverse})}>反向</button>
   </div>
  </>}
  {fx.kind==='svf'&&<div class="row between"><b>滤波模式</b><Select title="滤波模式" value={fx.mode} options={[[ 'low','低通'],['high','高通'],['band','带通'],['notch','陷波']]} set={mode=>set({mode})}/></div>}
  {fx.kind==='eq'&&<div class="row between"><b>均衡模式</b><Select title="均衡模式" value={fx.mode} options={[[ 'bell','钟形'],['lowShelf','低架'],['highShelf','高架']]} set={mode=>set({mode})}/></div>}
  {(fx.kind==='svf'||fx.kind==='eq')&&<>
   <Row {...main}/>
   <Row label="共振 Q" min={.5} max={16} step={.01} log value={fx.q} init={defaults[fx.kind].q} set={q=>set({q})}/>
   {fx.kind==='eq'&&<Row label="均衡增益" min={-18} max={18} step={.1} unit=" dB" value={fx.boost} init={4} set={boost=>set({boost})}/>}
  </>}
  {fx.kind==='chorus'&&<>
   <Row label="合唱速率" min={0} max={10} step={.01} unit=" Hz" value={fx.rate} init={.45} set={rate=>set({rate})}/>
   <Row {...main}/>
   <Row label="左右相差" min={0} max={360} step={1} unit="°" value={fx.spread*360} init={180} set={v=>set({spread:v/360})}/>
  </>}
  {fx.kind==='delay'&&<>
   <div class="row between"><b>乒乓回声</b><Switch name="乒乓回声" active={fx.pingPong} toggle={()=>set({pingPong:!fx.pingPong})}/></div>
   <Row {...main}/>
   <Row {...fraction} label="反馈" max={.84} value={fx.feedback} init={.38} set={feedback=>set({feedback})}/>
   <Row {...frequencies} label="反馈低通" min={200} value={fx.damping} init={8000} set={damping=>set({damping})}/>
  </>}
  {fx.kind!=='eq'&&fx.kind!=='chord'&&<Row {...fraction} label="干湿比" value={fx.wet} init={defaults[fx.kind].wet} set={wet=>set({wet})}/>}
 </div>
}
const modes={low:'低通',high:'高通',band:'带通',notch:'陷波',bell:'钟形',lowShelf:'低架',highShelf:'高架'}
export function ProcessorPlot({fx,rate,id}:{fx:Processor;rate:number;id:string}){
 const [values,show]=useState<Float32Array>()
 useFrame(()=>{
  const live=S.audio.active&&S.audio.probeUnit===id&&S.audio.probeGroup===S.g.id?S.audio.settings:undefined
  if(live!==values)show(live)
 },40)
 const line=(f:(x:number)=>number,opacity=1)=><polyline fill="none" stroke="currentColor" stroke-width="1.6" opacity={opacity}
  points={Array.from({length:91},(_,i)=>i+','+(42-clamp(f(i/90))*39)).join(' ')}/>
 let shape,caption
 if(fx.kind==='chord')return <ChordPlot fx={fx} wet={values?.[0]??fx.wet}/>
 if(fx.kind==='phaser'){
  const cycles=values?.[3]?3*fx[fx.scale]/values[3]:3
  shape=line(t=>maskGain(cycles*t-(values?.[0]??fx.offset),values?.[1]||fx.width,values?.[2]??fx.wet))
  caption=values?signed(values[4])+' Hz':fx[fx.scale]+({harmonic:' H',hz:' Hz',octave:' oct'})[fx.scale]
 }else if(fx.kind==='svf'||fx.kind==='eq'){
  const target=values?{...fx,cutoff:values[0],q:values[1],wet:values[2],boost:values[2]}:fx
  const mag=response(target,rate)
  const zero=fx.kind==='svf'?.66:.5
  shape=<><path d={'M0 '+(42-39*zero)+'h90'} stroke="currentColor" opacity=".28" stroke-dasharray="3 3"/>
   {line(t=>zero+20*Math.log10(Math.max(1e-6,mag(20*1000**t)))/(fx.kind==='svf'?72:44))}</>
  caption=values?round(values[0],0)+' Hz':modes[fx.mode]
 }else if(fx.kind==='chorus'){
  const wave=(x:number)=>.5+.48*fx.depth/10*Math.sin(2*Math.PI*x)
  shape=<>{line(x=>wave(2*x))}{line(x=>wave(2*x+fx.spread),.5)}</>
  caption=fx.rate+' Hz'
 }else{
  shape=Array.from({length:9},(_,i)=><path d={'M'+(3+i*10)+' 23v'+((i%2&&fx.pingPong?1:-1)*20*fx.feedback**(i*.5))} stroke="currentColor" stroke-width="3"/>)
  caption=fx.pingPong?'PING PONG':'STEREO'
 }
 return <div class="ge-fx-plot"><svg viewBox="0 0 90 45">{shape}</svg><span>{caption}</span></div>
}
