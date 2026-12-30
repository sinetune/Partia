import {Activity,AudioLines,Copy,Grid2X2,Plus,Search,SlidersHorizontal,Trash2,Unplug,Waves,Waypoints,X} from 'lucide-preact'
import {useState,useRef,useLayoutEffect} from 'preact/hooks'
import {type Group,OPS,type Env,type LFO,clamp} from '../dsp/model'
import {defaultUnison,type Unit,type Kind,type Cord,type Grid,type Port,output,ports,nodeName,limits,portInfo,ensureGrid,unitEnv,unitLfo,title,isOp} from '../dsp/grid'
import {UnisonPanel} from './unison-controls'
import {WavePanel,WavePreview,CycleControl} from './wave-controls'
import {defaultWave} from '../dsp/wave-read'
import {lfoVal} from '../dsp/math'
import {S} from './studio'
import {useFrame,setup,type NumberProps,IconButton,Slider,NumberField,Select,Switch,pct,ms,round,formatPan} from './controls'
import {LfoGraph,EnvGraph,shapeOptions} from './editor'
import {RandomPreview,randomSmoothing} from './curve'
import {categories,tint,possible} from './grid-layout'
import {palette} from './patchbay'
import {goto} from './inspector'
import {type Processor} from '../dsp/processors'
import {mainParam,ProcessorPanel,ProcessorPlot} from './processor-controls'

export function gridEdit(fn:(g:Group,grid:Grid)=>void,tag=''){
 S.edit(g=>fn(g,ensureGrid(g)),tag)
}
export function NodeIcon({kind}:{kind:Kind}){
 const Icon=kind==='env'?Activity:kind==='lfo'||kind==='tone'||kind==='chorus'?Waves:kind==='out'||kind==='receive'||kind==='delay'?Waypoints:isOp(kind)||kind==='svf'||kind==='eq'?SlidersHorizontal:kind==='source'||kind==='osc'||kind==='phaser'||kind==='chord'?AudioLines:Grid2X2
 return <Icon size={15}/>
}
export function Library({add}:{add:(k:Kind)=>void}){
 const [query,setQuery]=useState('')
 return <aside class="panel ge-library">
  <div class="ge-search"><Search size={15}/><input placeholder="搜索节点" aria-label="搜索节点" value={query} onInput={e=>setQuery(e.currentTarget.value)}/>{query&&<IconButton name="清空搜索" click={()=>setQuery('')}><X/></IconButton>}</div>
  <div class="ge-catalog">{categories.map(([name,kinds])=>{
   const found=kinds.filter(k=>(title(k)+k+(k==='tone'?'wavetable正弦sinewarp':k==='chord'?'和声调性吸附音阶scalechordifyharmonizer':'')).toLowerCase().includes(query.trim().toLowerCase()))
   return !!found.length&&<section><b>{name}</b>{found.map(k=>
    <button draggable title={'添加'+title(k)} data-kind={k} onDragStart={e=>{e.dataTransfer!.setData('application/x-grid-node',k);e.dataTransfer!.effectAllowed='copy'}} onClick={()=>add(k)} style={{'--ink2':tint(k)}}>
     <NodeIcon kind={k}/>{title(k)}<Plus size={13}/>
    </button>)}</section>
  })}</div>
 </aside>
}
function Row(p:NumberProps){
 return <div class="ge-control"><div class="row between"><span>{p.label}</span><NumberField {...p}/></div><Slider mini {...p}/></div>
}
function update(id:string,fn:(n:Unit,g:Group)=>void,tag=''){
 gridEdit((g,d)=>fn(d.nodes.find(n=>n.id===id)!,g),tag?tag+id:'')
}
const changeFX=(n:Unit)=>(values:Partial<Processor>)=>update(n.id,u=>{
 Object.assign(u.fx!,values)
},'intervals' in values||'mode' in values||'tonic' in values||'scale' in values?'':'processor-'+Object.keys(values)[0])
export function Toggle({n}:{n:Unit}){
 const op=S.g.ops.find(o=>o.id===n.id)
 return <Switch name={'启用'+title(n.kind)} active={op?op.on:n.on} toggle={()=>update(n.id,(u,g)=>{
  if(op)g.ops.find(o=>o.id===u.id)!.on=!op.on
  else u.on=!u.on
 })}/>
}
export function primary(n:Unit):NumberProps|undefined{
 const id=n.id,k=n.kind
 const set=(x:number)=>update(id,u=>{u.value=x},'value')
 const base={value:n.value,set,step:.01,init:0}
 if(n.fx)return mainParam(n.fx,changeFX(n))
 if(isOp(k)){
  const d=OPS[k],op=S.g.ops.find(o=>o.id===id)!
  return {...d,label:d.name,value:op.value,unit:' '+d.unit,log:['low','high','comb'].includes(k),set:x=>update(id,(_,g)=>{g.ops.find(o=>o.id===id)!.value=x},'op')}
 }
 if(k==='source'||k==='tone'||k==='osc')return {...base,label:'移调',min:-48,max:48,unit:' st'}
 if(k==='filter')return {...base,label:'截止频率',min:20,max:20000,step:1,init:1700,log:true,unit:' Hz'}
 if(k==='drive')return {...base,label:'驱动',min:.1,max:24,init:2,unit:' ×'}
 if(k==='constant'||k==='math')return {...base,label:k==='constant'?'常量':'偏移',min:-4,max:4,init:k==='constant'?1:0}
 if(k==='lfo')return {...base,label:'速率',value:unitLfo(S.g,n).rate,min:.005,max:40,step:.005,init:1,log:true,unit:' Hz',set:v=>update(id,(u,g)=>{unitLfo(g,u).rate=v},'rate')}
 if(k==='env')return {...base,label:'释放 R',value:unitEnv(S.g,n).r,min:.001,max:12,step:.001,init:.28,log:true,format:ms,set:v=>update(id,(u,g)=>{unitEnv(g,u).r=v},'release')}
 if(k==='out')return {...base,label:'组音量',value:S.g.gain,min:-60,max:12,unit:' dB',step:.1,set:v=>S.edit(g=>{g.gain=v},'gain')}
 if(k==='balance')return {...base,label:'声像',value:n.pan,min:-1,max:1,format:formatPan,set:v=>update(id,u=>{u.pan=v},'pan')}
 if(k==='macro')return {...base,label:'全局宏',min:0,max:1,value:S.p.macro,format:pct,set:v=>S.mutate(p=>{p.macro=v},'macro')}
 if(output(k)==='audio')return trim(n)
}
function trim(n:Unit):NumberProps{
 return {label:'增益',value:n.trim,min:-60,max:12,step:.1,init:0,unit:' dB',set:v=>update(n.id,u=>{u.trim=v},'trim')}
}
export function Preview({n}:{n:Unit}){
 const k=n.kind
 if(n.fx)return <ProcessorPlot fx={n.fx} id={n.id} rate={S.sr*S.p.quality}/>
 if(k==='source'||k==='osc')return <svg viewBox="0 0 90 45">{S.p.partials.slice(0,22).map((p,j)=><path d={'M'+(2+j*4)+' 44v-'+42*clamp(Math.sqrt(p.amp))} stroke="currentColor" stroke-width="2.6"/>)}</svg>
 if(k==='env'){
  const e=unitEnv(S.g,n),a=4+18*e.a/(e.a+.18),d=a+4+21*e.d/(e.d+.25),r=86-30*e.r/(e.r+.28),y=42-e.s*39
  return <svg viewBox="0 0 90 45"><path d={`M1 42L${a} 3Q${(a+d)/2} ${y} ${d} ${y}H${r}Q${(r+89)/2} 42 89 42`} fill="none" stroke="currentColor" stroke-width="2"/></svg>
 }
 if(k==='tone')return <WavePreview w={n.wave??defaultWave}/>
 if(k==='lfo'&&unitLfo(S.g,n).shape==='random')return <RandomPreview o={unitLfo(S.g,n)} node={n.id}/>
 if(k==='lfo')return <svg viewBox="0 0 90 45"><polyline fill="none" stroke="currentColor" stroke-width="2" points={Array.from({length:90},(_,i)=>i+','+(22-19*lfoVal(unitLfo(S.g,n),i/90))).join(' ')}/></svg>
 return null
}
const notes:Partial<Record<Kind,string>>={
 chord:'拖到绿色分音线上。叠加音程和调性吸附各自保存设置。干湿比可连接包络、LFO 和宏控制。',
 phaser:'宽度是凹口在一个间距内的占比。正速度向高处扫描。暂停会固定扫描相位，偏移和宽度仍可调制。反向会翻转叠加调制后的速度。',
 svf:'二阶状态变量滤波器。共振 Q 控制截止处的峰值或带宽。频率控制线以八度为单位，+1 将频率翻倍。',
 eq:'串联多颗可做多段均衡。钟形在中心频率提升或衰减，低架与高架分别调整两端。0 dB 直通。',
 chorus:'每个键独立起振。左右延迟围绕 12 ms 变化，相差 180° 时两边反向扫动。干湿比设到 100% 可用作颤音。',
 delay:'每个键独立回声，松键后继续衰减。乒乓模式将湿声合为单声道，从左向右交替。反馈低通只影响后续重复。',
 source:'取本组筛选后的 A/B 或上游分音。可分叉给多个处理器或加法振荡器。',
 env:'门控未接线时跟随按键。接入控制信号后，超过 0.5 起音，回落或松键时释放。',
 lfo:'双极控制信号。门控上升超过 0.5 时重置相位。点线调深度，可在波形框手绘曲线。',
 osc:'需要分音输入。振幅未接线时跟随按键门。FM、PM、AM 和 RM 输入按音频速率工作。',
 tone:'默认正弦。用紫线调制波表位置、频谱量和 Warp 量。点波形进入手绘、WAV 导入和离线烘焙。',
 out:'音频输入自动求和。分音输入供下游组继承。调制发送默认取第一个加法振荡器，可接线指定。',
 mix:'将所有音频输入相加，再调整电平。',
 vca:'将音频乘以振幅控制信号。没有控制线时，振幅为 1。',
 math:'A × B + 偏移。B 未连接时为 1。',
 residue:'使用 B 的分带残差。需要接入分音源，并将 Morph 调向 B。',
 receive:'接收总蓝图中发往本组的音频发送。',
 filter:'一阶低通。参数端口调制截止频率，满深度对应八个八度。',
 drive:'双曲正切饱和，参数端口改变驱动强度。'
}
function Params({n}:{n:Unit}){
 const g=S.g,k=n.kind,id=n.id,main=primary(n)
 if(n.fx)return <><ProcessorPanel fx={n.fx} set={changeFX(n)}/>
  {n.fx.kind==='phaser'&&<div class="ge-axis">{n.fx.scale==='harmonic'?'从 H1 起按原编号排列，自由分音直通。':n.fx.scale==='hz'?'按入口频率等距排列，起点为 0 Hz。':'按入口频率的八度排列，起点为 A4 · 440 Hz。'}</div>}
 </>
 if(k==='env'){
  const env=unitEnv(g,n),change=(v:Partial<Env>)=>update(id,(u,g)=>Object.assign(unitEnv(g,u),v),'adsr'+Object.keys(v)[0])
  return <>
   <EnvGraph env={env} set={change}/>
   {(['a','d','s','r'] as const).map((key,i)=><Row label={['起音 A','衰减 D','保持 S','释放 R'][i]} value={env[key]} min={key==='s'?0:.001} max={key==='s'?1:key==='a'?10:12} step={.001} log={key!=='s'} format={key==='s'?pct:ms} set={v=>change({[key]:v})}/>)}
  </>
 }
 if(k==='lfo'){
  const o=unitLfo(g,n),change=(v:Partial<LFO>)=>update(id,(u,g)=>Object.assign(unitLfo(g,u),v),'lfo'+Object.keys(v)[0])
  return <>
   <Select title="节点波形" options={shapeOptions} value={o.shape} set={shape=>change({shape})}/>
   <LfoGraph o={o} set={change} node={id}/>
   <Row {...main!}/>
   {o.shape==='random'&&<Row {...randomSmoothing(o,change)}/>}
   <Row label="起始相位" min={-360} max={360} unit="°" value={o.phase} step={1} set={phase=>change({phase})}/>
   <Row label="分音相差" min={-360} max={360} unit="°" value={o.step} step={1} set={step=>change({step})}/>
   <div class="row"><button class={'mini'+(o.retrigger?' on':'')} onClick={()=>change({retrigger:!o.retrigger})}>重触发</button><button class={'mini'+(o.once?' on':'')} onClick={()=>change({once:!o.once})}>单次</button></div>
  </>
 }
 return <>
  {k==='tone'&&<WavePanel key={id} id={id} w={n.wave??defaultWave} set={(wave,tag)=>update(id,u=>{u.wave=wave},tag?'wave-'+tag:'')}/>}
  {k==='osc'&&<CycleControl n={n} toggle={()=>update(id,u=>{if(u.cycle)delete u.cycle;else u.cycle=true})}/>}
  {main&&<Row {...main}/>}
  {(k==='tone'||k==='osc')&&<>
   <UnisonPanel key={id} u={n.unison??defaultUnison} firstId={k==='tone'?1:S.plan.layers.find(l=>l.g.id===g.id)?.ids[0]??1}
    edit={(v,tag)=>update(id,x=>{
     x.unison={...defaultUnison,...x.unison,...v}
     if(!x.unison.voices)delete x.unison.voices
    },tag===undefined?'unison'+Object.keys(v)[0]:tag)}/>
   <Row {...trim(n)}/><Row label="声像" value={n.pan} min={-1} max={1} init={0} format={formatPan} set={pan=>update(id,u=>{u.pan=pan},'pan')}/>
  </>}
  {k==='source'&&<>
   <Row label="本组 Morph" disabled={!!g.source} min={0} max={1} step={.001} value={g.follow?S.p.morph:g.morph} format={pct} set={v=>S.edit(g=>{g.follow=false;g.morph=v},'layerMorph')}/>
   <div class="row between">跟随全局 Morph<Switch name="跟随全局 Morph" active={g.follow} toggle={()=>S.edit(g=>{g.follow=!g.follow})}/></div>
   <button class="action" onClick={()=>S.open('scope')}>分音范围</button>
   <button class="action" onClick={()=>goto('edit')}>编辑 A/B 素材</button>
  </>}
  {k==='residue'&&<Row label="本组残差" min={0} max={2} value={g.noise} format={pct} set={v=>S.edit(g=>{g.noise=v},'noise')}/>}
  {k==='out'&&<div class="row between">直达主输出<Switch name="直达主输出" active={g.output} toggle={()=>S.edit(g=>{g.output=!g.output})}/></div>}
 </>
}
export function cableName(grid:Grid,c:Cord){
 const name=(id:string)=>{const i=grid.nodes.findIndex(n=>n.id===id);return nodeName(grid.nodes[i])+' '+(i+1)}
 return name(c.from)+' → '+name(c.to)+' · '+portInfo[c.port as Port][0]
}
type Details={grid:Grid;n?:Unit;c?:Cord;focus:(id:string)=>void;erase:()=>void;copy:()=>void}
export function Details({grid,n,c,focus,erase,copy}:Details){
 const links=n?grid.links.filter(w=>w.from===n.id||w.to===n.id):grid.links
 if(c){
  const [name,type,init,unit]=portInfo[c.port as Port]
  let [min,max,step]=limits(c.port)
  if(c.port==='rm'){min=0;max=1}
  const kind=grid.nodes.find(n=>n.id===c.from)!.kind
  const nodeLabel=(n:Unit)=>(grid.nodes.indexOf(n)+1)+' · '+nodeName(n)
  const sources=grid.nodes.filter(n=>n.id!==c.to&&possible(n.kind,c.port as Port)).map(n=>[n.id,nodeLabel(n)] as [string,string])
  const targets=grid.nodes.filter(n=>n.id!==c.from).flatMap(n=>ports(n.kind).filter(p=>possible(kind,p)).map(p=>[n.id+':'+p,nodeLabel(n)+' · '+portInfo[p][0]] as [string,string]))
  return <aside class="panel ge-details">
   <div class="row between"><b style={{color:palette[type]}}>{name}连接</b><IconButton name="返回接收节点" click={()=>focus(c.to)}><X/></IconButton></div>
   <label class="ge-route">来源节点<Select title="改接来源" value={c.from} options={sources} set={id=>gridEdit((_,d)=>{d.links.find(w=>w.id===c.id)!.from=id})}/></label>
   <label class="ge-route">接收端口<Select title="改接端口" value={c.to+':'+c.port} options={targets} set={v=>gridEdit((_,d)=>{
    const [to,port]=v.split(':')
    const wire=d.links.find(w=>w.id===c.id)!
    if(port!==wire.port)wire.depth=portInfo[port as Port][2]
    wire.to=to;wire.port=port
   })}/></label>
   {!['partial','tap'].includes(c.port)&&<Row label="连接深度" value={c.depth} min={min} max={max} step={step} unit={unit} init={init} set={v=>gridEdit((g,d)=>{d.links.find(w=>w.id===c.id)!.depth=v},'wire'+c.id)}/>}
   {type==='control'&&<p class="hint">多路控制相加，负值反转方向。{c.port==='amount'?'此端口以参数范围的比例计。':unit===' oct'?'深度 +1 表示数值翻倍。':unit===' 周'?'每周等于 360°。':unit===''?'深度 1 相当于 100%。':''}</p>}
   {c.port==='audio'&&<p class="hint">1 为原始电平，0 静音，负值反相。多条音频线自动相加。</p>}
   <button class="action danger" onClick={erase}><Unplug/>断开连线</button>
  </aside>
 }
 return <aside class="panel ge-details">
  {n?<><div class="row between">
   <b class="row" style={{color:tint(n.kind)}}><NodeIcon kind={n.kind}/>{title(n.kind)}</b>
   {n.kind!=='out'&&<div class="row gap3"><IconButton name="复制节点" click={copy}><Copy/></IconButton><IconButton name="删除节点" click={erase}><Trash2/></IconButton></div>}
  </div>
  <input class="text-input" maxLength={28} aria-label="节点名称" value={n.name??''} placeholder={title(n.kind)} onChange={e=>{
   const name=e.currentTarget.value.trim()
   update(n.id,u=>{if(name)u.name=name;else delete u.name})
  }}/>
  <Probe n={n}/>
  <Params n={n}/>
  {notes[n.kind]&&<p class="hint">{notes[n.kind]}</p>}
  </>:<><b>组内节点</b><p class="hint">拖入节点，连接同色端口。左进右出。拖到空白处可创建兼容的节点。点选连线可调深度。</p></>}
  <div class="ge-links"><b>连线 · {links.length}</b>
   {links.map(w=><button key={w.id} onClick={()=>focus(w.id)}><i class="dot" style={{background:palette[portInfo[w.port as Port][1]]}}/>{cableName(grid,w)}</button>)}
  </div>
 </aside>
}

/** One read-only tap, observing the newest voice without adding an audio connection. */
function Probe({n}:{n:Unit}){
 const canvas=useRef<HTMLCanvasElement>(null),status=useRef<HTMLSpanElement>(null)
 const history=useRef(new Float32Array(80)),last=useRef<Float32Array>()
 const type=output(n.kind)??'audio',group=S.g.id
 useLayoutEffect(()=>{
  S.audio.observe(group,n.id)
  return ()=>S.audio.observe()
 },[group,n.id])
 useFrame(()=>{
  if(!canvas.current||!status.current)return
  const data=S.audio.active?S.audio.probe:undefined
  if(n.kind==='lfo'&&data&&data===last.current)return
  const {ctx,w,h}=setup(canvas.current)
  ctx.strokeStyle='#344151';ctx.lineWidth=1
  ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke()
  if(!data){
   status.current.textContent='待触发'
   history.current.fill(0)
   return
  }
  const color=palette[type]
  ctx.fillStyle=ctx.strokeStyle=color
  if(type==='partial'){
   const layer=S.plan.layers.find(l=>l.g.id===group)
   const rows=layer?.program.steps.find(s=>s.u.id===n.id)?.rows??1
   const slots=layer?.ids.length??0,total=slots*rows,count=Math.min(data.length,total)
   let active=0
   for(let i=0;i<count;i++){
    if(data[i]>1e-6)active++
    if(rows>1&&i%slots===0)ctx.fillStyle=['#71e3c1','#ffb579','#b5a2fb','#83bfff'][Math.floor(i/slots)%4]
    const a=clamp(1+20*Math.log10(Math.max(1e-6,data[i]))/72)
    ctx.fillRect(w*i/count,h-h*a,Math.max(1,w/count*.68),h*a)
   }
   status.current.textContent=rows>1?(total>count?'前 '+count+' / '+total:active+' / '+total)+' 根':active+' / '+count+' 根'
  }else{
   const control=type==='control'
   if(control&&data!==last.current){
    history.current.copyWithin(0,1);history.current[79]=data[0];last.current=data
   }
   let peak=0
   const samples=control?history.current:data,len=control?80:128
   for(let side=0;side<(control?1:2);side++){
    ctx.globalAlpha=side?.55:1;ctx.lineWidth=1.5;ctx.beginPath()
    for(let i=0;i<len;i++){
     const x=samples[i+side*len]
     peak=Math.max(peak,Math.abs(x))
     ctx.lineTo(i*w/(len-1),h*.5-clamp(x,-1,1)*h*.46)
    }
    ctx.stroke()
   }
   status.current.textContent=control?String(round(data[0],3)):peak>1e-6?round(20*Math.log10(peak),1)+' dB':'−∞ dB'
  }
 },n.kind==='lfo'?0:40)
 return <div class="ge-probe" style={{color:palette[type]}}>
  <div class="row between"><span>当前声部 · {type==='partial'?'分音':type==='audio'?'音频':'控制'}</span><span class="num" ref={status}/></div>
  <canvas ref={canvas}/>
 </div>
}
