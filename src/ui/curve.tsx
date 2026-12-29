import {useRef,useState,useLayoutEffect} from 'preact/hooks'
import {ArrowLeft,ArrowRight,Maximize2,PenLine,Waypoints,Trash2,X} from 'lucide-preact'
import {type LFO,clamp} from '../dsp/model'
import {curveSegment,curveValue,lfoVal} from '../dsp/math'
import {S} from './studio'
import {IconButton,NumberField,Slider,useCanvas,setup,round,signed,type NumberProps} from './controls'
import {freshSeed,streamId} from '../dsp/random'

type Hook={o:LFO;set:(change:Partial<LFO>)=>void;node?:string}
export function randomSmoothing(o:LFO,set:Hook['set']):NumberProps{
 return {label:'平滑度',value:round((o.smoothing??0)*100,2),min:0,max:100,init:0,step:.1,unit:'%',
  disabled:o.once,set:percent=>set({smoothing:percent/100})}
}
// All sizes of the same preview share their idle curve, independent of the
// audio session. While playing, use the DSP's actual sample and phase.
const previewSession=freshSeed()
function useRandomSteps(o:LFO,node:string){
 const key=o===S.p.master?'master':S.g.id+':'+node
 const preview=previewSession^streamId(key,'preview')
 const [current,show]=useState<[number,number]>()
 useLayoutEffect(()=>{
  if(o.shape!=='random')return
  let previous:[number,number]|undefined,frame=0
  const refresh=()=>{
   const next=S.audio.active?S.meter.randomTrace?.[key]:undefined
   if(next?.[0]!==previous?.[0]||next?.[1]!==previous?.[1])show(next)
   previous=next
   frame=requestAnimationFrame(refresh)
  }
  show(undefined);refresh()
  return ()=>cancelAnimationFrame(frame)
 },[key,o.shape])
 const position=current?.[1]??0,cycle=Math.floor(position)
 return {seed:current?.[0]??preview,live:!!current,cycle,position,start:Math.floor(cycle/8)*8}
}
export function RandomPreview({o,node}:{o:LFO;node:string}){
 const r=useRandomSteps(o,node)
 const width=(o.smoothing??0)*11.25
 const y=(i:number)=>22-19*lfoVal(o,r.start+i,r.seed)
 let path='M0 '+y(0)
 for(let i=0;i<8;i++){
  const end=(i+1)*11.25
  path+='H'+(end-width)
  if(width)path+='C'+(end-width*2/3)+' '+y(i)+' '+(end-width/3)+' '+y(i+1)+' '+end+' '+y(i+1)
  else if(i<7)path+='V'+y(i+1)
 }
 return <svg viewBox="0 0 90 45"><path fill="none" stroke="currentColor" stroke-width="1.8" d={path}/></svg>
}
type Shape={points:number[];positions:number[];bends:number[]}
const gap=.00001
function shape(o:LFO,r:ReturnType<typeof useRandomSteps>):Shape{
 if(o.shape==='random'){
  const points:number[]=[],positions:number[]=[]
  const width=o.once?0:o.smoothing??0
  for(let i=0;i<8;i++){
   const add=(x:number)=>{points.push(lfoVal(o,r.start+i+x,r.seed));positions.push((i+x)/8)}
   add(0)
   if(width<.001)add(1-.00016)
   else{
    // Preserve the visible ease when the user starts drawing on random.
    if(width<.9999)add(1-width)
    for(let j=1;j<8;j++)add(1-width+width*j/8)
   }
  }
  points.push(o.once?points.at(-1)!:points[0]);positions.push(1)
  return {points,positions,bends:Array(points.length-1).fill(0)}
 }
 const points=o.shape==='curve'?[...o.points]:Array.from({length:17},(_,i)=>lfoVal(o,i/16))
 const n=points.length-1
 return {points,positions:o.shape==='curve'&&o.positions?[...o.positions]:points.map((_,i)=>i/n),
  bends:o.shape==='curve'&&o.bends?[...o.bends]:Array(n).fill(0)}
}
function setPoint(d:Shape,i:number,x:number,y:number,once:boolean){
 const last=d.points.length-1
 if(i&&i<last){
  // A point can pass its neighbours without quantising its time to an old slot.
  const bend=d.bends[i]
  d.positions.splice(i,1);d.points.splice(i,1);d.bends.splice(i,1)
  i=curveSegment(d.positions,clamp(x))+1
  const lo=d.positions[i-1],hi=d.positions[i]
  d.positions.splice(i,0,hi-lo>2*gap?clamp(round(x,6),lo+gap,hi-gap):(lo+hi)*.5)
  d.points.splice(i,0,0);d.bends.splice(i,0,bend)
 }
 d.points[i]=round(clamp(y,-1,1),6)
 if(!once&&(i===0||i===last))d.points[last-i]=d.points[i]
 return i
}
function remove(d:Shape,i:number){
 if(i<1||i>=d.points.length-1)return false
 d.points.splice(i,1);d.positions.splice(i,1);d.bends.splice(i,1);d.bends[i-1]=0
 return true
}
function copy(d:Shape){return {points:[...d.points],positions:[...d.positions],bends:[...d.bends]}}
function Curve({o,set,node='lfo',large=false,expand,close}:{large?:boolean;expand?:()=>void;close?:()=>void}&Hook){
 const random=useRandomSteps(o,node),isRandom=o.shape==='random'
 const d=shape(o,random),count=d.points.length
 const [selected,select]=useState(0),[brush,setBrush]=useState(false)
 const at=clamp(selected,0,count-1),seg=Math.min(at,count-2)
 const commit=(data:Shape)=>set({shape:'curve',...copy(data)})
 const removePoint=(i:number)=>{if(remove(d,i)){commit(d);select(i-1)}}
 const margin=large?20:9
 const ref=useCanvas(canvas=>{
  const {ctx:c,w,h}=setup(canvas)
  if(w<40||h<30)return
  const W=w-2*margin,H=h-2*margin
  const X=(x:number)=>margin+W*x,Y=(v:number)=>margin+(1-v)*H/2
  for(let i=0;i<=16;i++){
   c.fillStyle=i%4?'#222c38':'#303d4b'
   c.fillRect(Math.round(X(i/16)),margin,1,H)
  }
  for(let i=-4;i<=4;i++){
   c.fillStyle=i?'#27323d':'#475365'
   c.fillRect(margin,Math.round(Y(i/4)),W,1)
  }
  if(large){
   c.font='10px Plex, monospace';c.fillStyle='#9ba9b8';c.textAlign='center'
   for(let i=0;i<=4;i++)c.fillText(isRandom?String(random.start+i*2):i*25+'%',X(i/4),h-5)
   for(let i=-1;i<=1;i++)c.fillText(String(i),10,Y(i)+3)
  }
  const custom=o.shape==='curve'
  if(isRandom&&random.live&&!o.once){
   c.fillStyle='#71e3c11c'
   c.fillRect(X((random.cycle-random.start)/8),margin,W/8,H)
  }
  for(const voice of o.step?[2,1,0]:[0]){
   c.beginPath()
   for(let j=0;j<W+1;j++){
    const x=clamp(j/W),t=x-voice*o.step/360
    const value=isRandom?lfoVal(o,random.start+Math.min(x*8,7.999999)-voice*o.step/360,random.seed)
     :custom&&!voice?curveValue(o,x):lfoVal(o,t+(custom?0:o.phase/360))
    c.lineTo(X(x),Y(value))
   }
   c.lineWidth=voice?1:1.9;c.strokeStyle=voice?'#9983d367':'#beabff';c.stroke()
   if(!voice){
    const grad=c.createLinearGradient(0,0,0,h)
    grad.addColorStop(0,'#ae8af537');grad.addColorStop(1,'#ac8df904')
    c.lineTo(w-margin,h-margin);c.lineTo(margin,h-margin);c.fillStyle=grad;c.fill()
   }
  }
  if(custom)for(let i=0;i<count;i++){
   const x=X(d.positions[i]),y=Y(d.points[i])
   if(i===at){
    c.fillStyle='#e9deff48';c.fillRect(x,margin,1,H);c.fillRect(margin,y,W,1)
   }
   if(!large&&i!==at&&count>56)continue
   c.beginPath();c.arc(x,y,i===at?5:large?4:3,0,Math.PI*2)
   c.fillStyle=i===at?'#71e3c1':'#141925';c.strokeStyle=i===at?'#bffff0':'#c2affe';c.lineWidth=1.7;c.fill();c.stroke()
  }
  if(isRandom&&random.live&&o.smoothing&&!o.once){
   c.beginPath()
   c.arc(X((random.position-random.start)/8),Y(lfoVal(o,random.position,random.seed)),3.5,0,Math.PI*2)
   c.fillStyle='#71e3c1';c.fill()
  }
 },[o,large,at,random.seed,random.position,random.live])
 function down(e:PointerEvent){
  if(e.button!==0&&e.button!==2)return
  e.preventDefault()
  const canvas=ref.current!,rect=canvas.getBoundingClientRect(),W=rect.width-2*margin,H=rect.height-2*margin
  if(W<=0||H<=0)return
  const pos=(ev:PointerEvent)=>({x:clamp((ev.clientX-rect.left-margin)/W),y:clamp(1-2*(ev.clientY-rect.top-margin)/H,-1,1)})
  const p=pos(e)
  let i=-1,dist=large?12:9
  for(let j=0;j<d.points.length;j++){
   const delta=Math.hypot((p.x-d.positions[j])*W,(p.y-d.points[j])*H*.5)
   if(delta<dist){i=j;dist=delta}
  }
  S.lastAction=''
  if(e.button===2){if(i>=0&&o.shape==='curve')removePoint(i);return}
  const bend=e.altKey,paint=brush&&!bend
  if(bend)i=curveSegment(d.positions,p.x)
  else if(paint){
   const original={...o,...copy(d),shape:'curve' as const}
   d.positions=Array.from({length:193},(_,i)=>i/192)
   d.points=d.positions.map(x=>curveValue(original,x));d.bends=Array(192).fill(0)
   i=Math.round(p.x*192)
  }else if(i===-1){
   const k=curveSegment(d.positions,p.x)
   if(p.x-d.positions[k]<gap*2)i=k
   else if(d.positions[k+1]-p.x<gap*2)i=k+1
   else{
    if(count===256){S.message('曲线最多 256 个点，可右键删除中间点',true);return}
    i=k+1;d.points.splice(i,0,p.y);d.positions.splice(i,0,p.x);d.bends.splice(i,0,0);d.bends[i-1]=0
   }
   i=setPoint(d,i,p.x,p.y,o.once)
   commit(d)
  }
  select(i)
  const startX=d.positions[i],startY=d.points[i],startBend=d.bends[i]??0
  let previous=-1
  const move=(ev:PointerEvent)=>{
   const scale=ev.shiftKey?.1:1
   const x=startX+(ev.clientX-e.clientX)*scale/W,y=startY-2*(ev.clientY-e.clientY)*scale/H
   if(bend)d.bends[i]=round(clamp(startBend+(ev.clientY-e.clientY)*2*scale/H,-1,1),5)
   else if(paint){
    const pt=pos(ev),index=Math.round(pt.x*192)
    if(previous>=0&&previous!==index){
     for(let j=Math.min(previous,index)+1;j<Math.max(previous,index);j++)
      d.points[j]=d.points[previous]+(pt.y-d.points[previous])*(j-previous)/(index-previous)
    }
    setPoint(d,index,d.positions[index],pt.y,o.once);select(index);previous=index
   }else {i=setPoint(d,i,x,y,o.once);select(i)}
   commit(d)
  }
  if(paint||o.shape!=='curve')move(e)
  const end=()=>{canvas.removeEventListener('pointermove',move);canvas.removeEventListener('lostpointercapture',end);S.lastAction=''}
  canvas.setPointerCapture(e.pointerId);canvas.addEventListener('pointermove',move);canvas.addEventListener('lostpointercapture',end)
 }
 const edit=(v:number,axis:'x'|'y')=>{select(setPoint(d,at,axis==='x'?v:d.positions[at],axis==='y'?v:d.points[at],o.once));commit(d)}
 const tools=<div class="row gap3 curve-tools">
  <IconButton name="控制点模式" active={!brush} click={()=>setBrush(false)}><Waypoints/></IconButton>
  <IconButton name="连续画笔" active={brush} click={()=>setBrush(true)}><PenLine/></IconButton>
  {!large&&<IconButton name="精确编辑 LFO 曲线" click={expand}><Maximize2/></IconButton>}
 </div>
 const graph=<div class="well lfo-graph"><canvas data-qa={large?'large-curve':'curve'} ref={ref} onPointerDown={down} onContextMenu={e=>e.preventDefault()} title={isRandom?'每周期取一个新值。手绘会转换为自由曲线。':'点击加点，横纵拖动，Shift 微调，Alt 拖动弯曲，右键删点'}/>
  {isRandom&&<span class="lfo-sample num" title="绿色标记为当前周期，平滑度决定过渡时长">{random.live?'实时 '+signed(lfoVal(o,random.position,random.seed),3):o.once?'单次保持':'8 周期预览'}</span>}
  {!large&&tools}</div>
 if(!large)return graph
 return <article>
  <header class="modal-top row between"><h2>LFO · 自由曲线</h2><div class="row"><button class="mini" onClick={()=>{commit({positions:[0,1],points:[0,0],bends:[0]});select(0);setBrush(false)}}>清空折点</button>{tools}<IconButton name="关闭曲线编辑" click={close}><X/></IconButton></div></header>
  <section class="dialog-inner">
   {graph}
   {isRandom&&<Slider {...randomSmoothing(o,set)}/>}
   <div class="row curve-fields">
    <div class="row gap3">
     <IconButton name="前一个控制点" disabled={!at} click={()=>select(at-1)}><ArrowLeft/></IconButton>
     <span class="num">{at+1} / {count}</span>
     <IconButton name="后一个控制点" disabled={at===count-1} click={()=>select(at+1)}><ArrowRight/></IconButton>
     <IconButton name="删除控制点" disabled={!at||at===count-1} click={()=>removePoint(at)}><Trash2/></IconButton>
    </div>
    <span>时间 <NumberField label="控制点时间" min={0} max={100} step={.001} unit="%" format={v=>round(v,3)+'%'} value={d.positions[at]*100} disabled={!at||at===count-1} set={v=>edit(v/100,'x')}/></span>
    <span>数值 <NumberField label="控制点数值" min={-1} max={1} step={.00001} format={v=>String(round(v,5))} value={d.points[at]} set={v=>edit(v,'y')}/></span>
    <Slider label="段弯曲" value={d.bends[seg]} min={-1} max={1} step={.001} init={0} set={v=>{d.bends[seg]=v;commit(d)}}/>
   </div>
   <p class="hint">点击加点，拖动调整时间和数值。按 Shift 微调，Alt 上下拖动改变曲线弯曲度，右键删除。循环时首尾联动。</p>
  </section>
 </article>
}
function Enlarged({close,...props}:Hook&{close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
 return <dialog class="curve-window" ref={ref} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}><Curve {...props} large close={close}/></dialog>
}
export function LfoGraph(props:Hook){
 const [expanded,toggle]=useState(false)
 return <><Curve {...props} expand={()=>toggle(true)}/>{expanded&&<Enlarged {...props} close={()=>toggle(false)}/>}</>
}
