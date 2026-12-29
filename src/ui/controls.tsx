import {useEffect,useLayoutEffect,useRef,useState} from 'preact/hooks'
import type {ComponentChildren,RefObject} from 'preact'
import {ChevronDown, X} from 'lucide-preact'
import {S} from './studio'
import {clamp} from '../dsp/model'
export const round=(v:number,n=2)=>Number(v.toFixed(n))
export const format=(n:number,s:string='')=>round(n,2)+s
export const pct=(x:number)=>Math.round(x*100)+'%'
export const ms=(v:number)=>v<1?Math.round(v*1000)+' ms':round(v,2)+' s'
export const signed=(v:number,d=2)=>v>0?'+'+round(v,d):String(round(v,d))
export const formatPan=(x:number)=>Math.abs(x)<.01?'C':(x<0?'L ':'R ')+Math.round(Math.abs(x)*100)
export type NumberProps={label:string;value:number;min:number;max:number;step?:number;init?:number;unit?:string;set:(n:number)=>void;log?:boolean;format?:(v:number)=>string;disabled?:boolean}
type DialProps=NumberProps&{size?:number;accent?:string;big?:boolean;motion?:()=>number;hideLabel?:boolean}
export type Opt<T>=[T,string]
export function Select<T extends string|number>({value,set,options,title,cls='',disabled=false}:{value:T;set:(v:T)=>void;options:Opt<T>[];title:string;cls?:string;disabled?:boolean}){
 return <label class={'select '+cls+(disabled?' disabled':'')} title={title}><select aria-label={title} disabled={disabled} value={String(value)} onChange={e=>{const opt=options.find(v=>String(v[0])===e.currentTarget.value);if(opt)set(opt[0])}}>
  {options.map(([k,v])=><option value={String(k)} key={k}>{v}</option>)}
 </select><ChevronDown size={13}/></label>
}
export function IconButton({name,children,click,active=false,disabled=false,cls='',...rest}:{name:string;children:ComponentChildren;click?:(e:MouseEvent)=>void;active?:boolean;disabled?:boolean;cls?:string;[x:string]:any}){
 return <button type="button" class={'icon '+cls+(active?' lit':'')} onClick={click as any} aria-label={name} title={name} disabled={disabled} {...rest}>{children}</button>
}
export function Switch({active,toggle,name}:{active:boolean;toggle:()=>void;name:string}){
 return <button type="button" class={'switch'+(active?' on':'')} onClick={toggle} role="switch" aria-checked={active} aria-label={name} title={name}><span/></button>
}
export function useFrame(cb:(time:number)=>void,period=30){
 const ref=useRef(cb);ref.current=cb
 useEffect(()=>{
  let frame=0,t0=-100
  const draw=(now:number)=>{if(now-t0>=period){ref.current(now);t0=now}frame=requestAnimationFrame(draw)}
  frame=requestAnimationFrame(draw)
  return ()=>cancelAnimationFrame(frame)
 },[period])
}
export function setup(c:HTMLCanvasElement) {
 const rect=c.getBoundingClientRect(),w=rect.width,h=rect.height,dpr=Math.min(2,window.devicePixelRatio||1)
 const ctx=c.getContext('2d')!
 if(w>0&&h>0){
  const x=Math.max(1,Math.round(w*dpr)),y=Math.max(1,Math.round(h*dpr))
  if(c.width!==x||c.height!==y){c.width=x;c.height=y}
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
 }
 return {ctx,w,h}
}
export function useCanvas(paint:(canvas:HTMLCanvasElement)=>void,deps:unknown[]){
 const ref=useRef<HTMLCanvasElement>(null)
 const current=useRef(paint);current.current=paint
 useLayoutEffect(()=>{
  const c=ref.current;if(!c)return
  const draw=()=>current.current(c)
  draw()
  const observer=new ResizeObserver(draw);observer.observe(c)
  return ()=>observer.disconnect()
 },[])
 useLayoutEffect(()=>{if(ref.current)current.current(ref.current)},deps)
 return ref
}
export function snap(v:number,a:number,b:number,s:number){
 return round(clamp(Math.round(v/s)*s,a,b),6)
}
function normalized(p:NumberProps,v:number){
 const y=clamp(v,p.min,p.max)
 return p.log&&p.min>0? Math.log(y/p.min)/Math.log(p.max/p.min):(y-p.min)/(p.max-p.min)
}
function unnorm(p:NumberProps,x:number){
 return p.log&&p.min>0?p.min*(p.max/p.min)**x:p.min+x*(p.max-p.min)
}
function nice(p:NumberProps){
 return p.format?p.format(p.value):format(p.value,p.unit||'')
}
function dragNumber(p:NumberProps,startEdit?:()=>void){
 return (event:any)=>{
  if(p.disabled||event.button!==0)return
  event.preventDefault()
  const el=event.currentTarget as HTMLElement
  el.focus({preventScroll:true})
  const id=event.pointerId
  el.setPointerCapture(id)
  const x=event.clientX,y=event.clientY,n=normalized(p,p.value)
  let moving=false
  const move=(e:PointerEvent)=>{
   const diff=(y-e.clientY)+(e.clientX-x)*.48
   if(!moving&&Math.abs(diff)<2)return
   moving=true
   p.set(snap(unnorm(p,clamp(n+diff/(e.shiftKey?1300:157))),p.min,p.max,p.step??.01))
  }
  const up=(e:PointerEvent)=>{
   el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);el.removeEventListener('lostpointercapture',up)
   if(!moving&&e.type==='pointerup'&&startEdit)startEdit()
   S.lastAction=''
  }
  el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);el.addEventListener('lostpointercapture',up)
 }
}
function numberKey(e:KeyboardEvent,p:NumberProps,start:()=>void){
 const key=e.key
 if(key==='Enter'){e.preventDefault();start();return}
 const delta=key==='ArrowUp'||key==='ArrowRight'?1:key==='ArrowDown'||key==='ArrowLeft'?-1:0
 if(delta||key==='Home'||key==='End'){
  e.preventDefault();e.stopPropagation()
  p.set(snap(delta?p.value+delta*(p.step??.01)*(e.shiftKey?10:1):key==='Home'?p.min:p.max,p.min,p.max,p.step??.01))
 }
}
function ValueBox({p,close}:{p:NumberProps;close:()=>void}){
 const ref=useRef<HTMLInputElement>(null),cancel=useRef(false)
 useLayoutEffect(()=>{ref.current?.focus();ref.current?.select()},[])
 return <input type="number" step="any" class="value-box" ref={ref} aria-label={p.label+' 数值'} defaultValue={String(round(p.value,5))} onBlur={e=>{
  const v=e.currentTarget.valueAsNumber
  if(!cancel.current&&Number.isFinite(v))p.set(snap(v,p.min,p.max,p.step??.01))
  close()
 }} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')cancel.current=true;if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()}}/>
}
export function NumberField(p:NumberProps){
 const [edit,setEdit]=useState(false)
 const start=()=>setEdit(true)
 if(edit)return <ValueBox p={p} close={()=>setEdit(false)}/>
 return <button type="button" disabled={p.disabled} class="num num-field" aria-label={p.label} title={p.label+' · 上下拖动，单击输入'} onPointerDown={dragNumber(p,start)} onKeyDown={e=>numberKey(e,p,start)}>{nice(p)}</button>
}
const xy=(ang:number,r:number)=>[50+r*Math.sin(ang*Math.PI/180),50-r*Math.cos(ang*Math.PI/180)]
function arc(a:number,b:number,r=44){
 const x=xy(a,r),y=xy(b,r)
 return 'M'+x.join(' ')+' A'+r+' '+r+' 0 '+(Math.abs(b-a)>180?1:0)+' '+(b>=a?1:0)+' '+y.join(' ')
}
export function Knob(p:DialProps){
 const [edit,setEdit]=useState(false)
 const el=useRef<HTMLDivElement>(null),indicator=useRef<SVGPathElement>(null)
 const start=()=>setEdit(true),size=p.size??44,big=p.big
 const v=normalized(p,p.value),degrees=-138+276*v
 const zero=p.min<0&&p.max>0?normalized(p,0):0
 const reset=()=>{if(p.init!==undefined)p.set(p.init)}
 useEffect(()=>{
  const node=el.current
  if(!node||p.disabled)return
  const wheel=(e:WheelEvent)=>{
   if(!e.deltaY)return
   e.preventDefault()
   const step=p.step??.01
   const d=e.shiftKey?1:Math.max(1,Math.round((p.max-p.min)/step/120))
   p.set(snap(p.value-Math.sign(e.deltaY)*step*d,p.min,p.max,step))
  }
  node.addEventListener('wheel',wheel,{passive:false})
  return ()=>node.removeEventListener('wheel',wheel)
 })
 useEffect(()=>{
  if(!p.motion)return
  let a=0
  const f=()=>{const k=indicator.current;if(k)k.setAttribute('d',arc(-138,276*clamp(p.motion!())-138,48));a=requestAnimationFrame(f)}
  f();return ()=>cancelAnimationFrame(a)
 },[!!p.motion])
 return <div class={'knob'+(big?' morph-pot':'')+(p.disabled?' disabled':'')} style={{'--accent':p.accent??'var(--teal)','--size':size+'px'}}>
  <div onPointerDown={dragNumber(p)} ref={el} onKeyDown={e=>numberKey(e,p,start)} onDblClick={reset} onContextMenu={e=>{e.preventDefault();start()}}
   role="slider" tabIndex={p.disabled?-1:0} aria-label={p.label} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={p.value} aria-valuetext={nice(p)} class="dial" title={p.label+' · 拖动或滚轮，Shift 微调，双击复位，右键输入原值'}>
   <svg viewBox="0 0 100 100" fill="none" class="dial-arc">
    {big&&<defs><linearGradient id="ringTint" gradientUnits="userSpaceOnUse" x1="6" x2="94"><stop stop-color="#68e2c6"/><stop offset=".53" stop-color="#b9e9c9"/><stop offset="1" stop-color="#ffac6a"/></linearGradient></defs>}
    {big&&Array.from({length:49},(_,j)=>{
     const a=-138+j*276/48
     return <path key={j} d={'M'+xy(a,49).join(' ')+'L'+xy(a,j%6===0?45.5:47).join(' ')} stroke={j/48<=v?'#9bc8bd':'#44505d'} stroke-width={j%6===0?1:.58}/>
    })}
    <path d={arc(-138,138,big?41:44)} stroke={big?'#303845':'#39414c'} stroke-width={big?3.5:6} stroke-linecap="round"/>
    {Math.abs(v-zero)>.0001&&<path d={arc(-138+zero*276,degrees,big?41:44)} stroke={big?'url(#ringTint)':'var(--accent)'} stroke-width={big?3.5:6} stroke-linecap="round"/>}
    {p.motion&&<path ref={indicator} stroke="#c8b0ff" stroke-width=".9"/>}
   </svg>
   <div class="pot-body"><div class="needle" style={{transform:'rotate('+degrees+'deg)'}}/></div>
   {big&&<div class="morph-num">{nice(p)}<small>MORPH</small></div>}
  </div>
  {edit?<ValueBox p={p} close={()=>setEdit(false)}/>:!big&&<button type="button" class="knob-value num" title={p.label+' · 点击输入原值'} onClick={start}>{nice(p)}</button>}
  {!big&&!p.hideLabel&&<span class="knob-label">{p.label}</span>}
 </div>
}
export function Slider(p:NumberProps&{cls?:string;accent?:string;mini?:boolean}){
 const x=normalized(p,p.value)
 return <label class={'slide '+(p.cls??'')} style={{'--accent':p.accent}}>
  {!p.mini&&<div class="row between"><span>{p.label}</span><span class="num">{nice(p)}</span></div>}
  <input aria-label={p.label} disabled={p.disabled} title={p.label+' '+nice(p)} type="range" min="0" max="10000" step="1" value={Math.round(x*10000)} style={{'--filled':pct(x)}} onDblClick={()=>{if(p.init!==undefined)p.set(p.init)}} onInput={e=>p.set(snap(unnorm(p,e.currentTarget.valueAsNumber/10000),p.min,p.max,p.step??.01))}/>
 </label>
}
export function Modal({title,children,wide=false}:{title:string;children:ComponentChildren;wide?:boolean}){
 const dlg=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{
  const d=dlg.current!
  d.showModal()
  return ()=>d.close()
 },[])
 return <dialog ref={dlg} onCancel={e=>{e.preventDefault();S.close()}} onClick={e=>{if(e.target===dlg.current)S.close()}} class={wide?'wide':''}>
  <article>
   <header class="row between modal-top"><h2>{title}</h2><IconButton name="关闭" click={()=>S.close()}><X size={18}/></IconButton></header>
   <section class="dialog-inner">{children}</section>
  </article>
 </dialog>
}

