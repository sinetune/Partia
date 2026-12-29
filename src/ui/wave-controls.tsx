import {useLayoutEffect,useMemo,useRef,useState} from 'preact/hooks'
import {ChevronLeft,ChevronRight,Copy,Download,Maximize2,PenLine,Play,Square,Trash2,Undo2,Upload,Waves,X} from 'lucide-preact'
import {clamp,noteName} from '../dsp/model'
import type {Unit} from '../dsp/grid'
import {cycleReason} from '../dsp/cycles'
import {assetFromFrames,bake,captureA,renderCurrent,renderedFrames,waveFrames} from '../dsp/wave-build'
import {importWave,exportWave,type Channel} from '../dsp/wave-file'
import {defaultWave,readWave,MAX_FRAMES,WAVE_SIZE as N,type WaveSpec,type WaveSource,type Warp,type SpectralMode} from '../dsp/wave-read'
import {download} from '../platform/audio'
import {S} from './studio'
import {NumberField,Slider,Select,IconButton,Switch,round,setup,useFrame,type Opt} from './controls'

const sources:Opt<WaveSource>[]=[
 ['sine','Sine · 正弦'],['basic','Basic · 基础波形'],['triangle','Triangle · 三角'],['saw','Saw · 锯齿'],
 ['square','Square · 方波'],['pulse','Pulse · 脉冲'],['organ','Organ · 音栓'],['glass','Glass · 玻璃'],['vowels','Vowels · 元音']
]
const spectrum:Opt<SpectralMode>[]=[
 ['off','关闭'],['vocode','Vocode · 谱包络'],['formScale','Form Scale · 共振峰'],
 ['stretch','Stretch · 谐波拉伸'],['inharmonic','Inharmonic · 非线性拉伸'],['smear','Smear · 涂抹'],
 ['random','Random · 随机幅度'],['low','Low Pass · 低通'],['high','High Pass · 高通'],
 ['disperse','Disperse · 相位弥散'],['shepard','Shepard · 八度交叠'],['skew','Skew · 频谱倾斜']
]
const shapes:Opt<Warp>[]=[
 ['off','关闭'],['sync','Sync · 同步'],['formant','Formant · 共振峰'],['quantize','Quantize · 相位量化'],
 ['bend','Bend + · 正弯曲'],['bendDown','Bend − · 反弯曲'],['squeeze','Squeeze · 挤压'],
 ['expand','Expand · 扩展'],['pwm','PWM · 脉宽'],['mirror','Mirror · 镜像'],
 ['fold','Fold · 折叠'],['drive','Drive · 饱和'],['asym','Asym · 不对称']
]
const lengths:Opt<number>[]=[[0,'自动 · 2048'],[256,'256 点'],[512,'512 点'],[1024,'1024 点'],[2048,'2048 点'],[4096,'4096 点'],[-1,'整段单周期']]
const channels:Opt<Channel>[]=[['left','左声道'],['right','右声道'],['mix','合并']]
type Edit=(w:WaveSpec,tag?:string)=>void
type Props={id:string;w:WaveSpec;set:Edit}
const activeSettings=(id:string)=>S.audio.active&&S.meter.notes&&S.audio.probeUnit===id&&S.audio.probeGroup===S.g.id?S.audio.settings:undefined
const findStep=(id:string)=>S.plan.layers.find(l=>l.g.id===S.g.id)?.program.steps.find(s=>s.u.id===id)
const labelFor=(w:WaveSpec)=>w.asset?.name??sources.find(v=>v[0]===w.source)![1]

export function CycleControl({n,toggle}:{n:Unit;toggle:()=>void}){
 const status=useRef<HTMLDivElement>(null)
 useFrame(()=>{
  const layer=S.plan.layers.find(l=>l.g.id===S.g.id),s=findStep(n.id)
  if(!status.current||!layer||!s?.stack)return
  const reason=n.cycle&&!s.cycles?cycleReason(S.p,layer,s):''
  const running=activeSettings(n.id)?.[3]??0
  const info=!n.cycle?'逐分音渲染':reason?'逐分音 · '+reason:
    running?'查表生效 · '+running+' 层':S.meter.notes?'逐分音 · 回到 A 后重新按键':
    (layer.g.follow?S.p.morph:layer.g.morph)>0?'切回 A 端后按键启用':'就绪 · '+new Set(s.cycles?.rows).size+' 组周期'
  if(status.current.textContent!==info)status.current.textContent=info
 },120)
 return <section class="cycle-panel">
  <div class="row between"><b>周期查表</b><Switch name="周期查表" active={!!n.cycle} toggle={toggle}/></div>
  <div ref={status} class="cycle-note"/>
 </section>
}
export function WavePreview({w}:{w:WaveSpec}){
 const path=useMemo(()=>{
  const f=renderCurrent(w)
  return Array.from({length:137},(_,i)=>round(i*90/136,2)+','+round(22-20*f[Math.round(i*N/136)%N],2)).join(' ')
 },[w])
 return <svg viewBox="0 0 90 45"><polyline fill="none" stroke="currentColor" stroke-width="1.7" points={path}/></svg>
}
function Control({label,value,set,disabled=false,init=0}:{label:string;value:number;set:(x:number)=>void;disabled?:boolean;init?:number}){
 const p={label,value:value*100,min:0,max:100,step:.01,init:init*100,disabled,format:(x:number)=>round(x,2)+'%',set:(x:number)=>set(x/100)}
 return <div class="ge-control"><div class="row between"><span>{label}</span><NumberField {...p}/></div><Slider mini {...p}/></div>
}
function Params({w,set}:Props){
 const options:Opt<WaveSource>[]=w.asset?[['custom',w.asset.name],...sources]:sources
 return <div class="wt-params">
  <div class="wt-unit"><b>波表源</b>
   <Select title="波表源" options={options} value={w.source} set={source=>{
    if(source!==w.source)set({...w,source,position:0,asset:undefined})
   }}/>
   <Control label="波表位置" value={w.position} set={position=>set({...w,position},'frame')} disabled={waveFrames(w).length===1}/>
  </div>
  <div class="wt-unit"><b>频谱变形</b>
   <Select title="频谱变形" options={spectrum} value={w.spectral} set={spectral=>set({...w,spectral})}/>
   <Control label="频谱量" value={w.depth} set={depth=>set({...w,depth},'depth')} disabled={w.spectral==='off'} init={.4}/>
  </div>
  <div class="wt-unit"><b>波形 Warp</b>
   <Select title="波形 Warp" options={shapes} value={w.warp} set={warp=>set({...w,warp})}/>
   <Control label="Warp 量" value={w.amount} set={amount=>set({...w,amount},'warp')} disabled={w.warp==='off'} init={.4}/>
  </div>
 </div>
}

function paint(ctx:CanvasRenderingContext2D,frame:Float32Array,width:number,mid:number,scale:number,color:string,stroke=1.6){
 ctx.beginPath()
 const n=Math.min(Math.ceil(width*2),N)
 for(let j=0;j<=n;j++)ctx.lineTo(j/n*width,mid-scale*frame[Math.floor(j*N/n)%N])
 ctx.strokeStyle=color;ctx.lineWidth=stroke;ctx.stroke()
}
function Display({id,w,set,large=false,draw=false}:{large?:boolean;draw?:boolean}&Props){
 const ref=useRef<HTMLCanvasElement>(null),tag=useRef<HTMLSpanElement>(null)
 const drag=useRef<{frame:Float32Array;i:number;y:number}>()
 const pool=useMemo(()=>new Float32Array(N),[])
 const frames=waveFrames(w),total=frames.length,index=Math.round(w.position*(total-1))
 const processed=useMemo(()=>renderCurrent(w),[w])
 const dirty=useRef(true)
 useLayoutEffect(()=>{dirty.current=true},[w,draw])
 useLayoutEffect(()=>{
  const observer=new ResizeObserver(()=>{dirty.current=true})
  observer.observe(ref.current!);return ()=>observer.disconnect()
 },[])
 const old=useRef<Float32Array>()
 function refresh(){
  if(!ref.current||!tag.current)return
  const settings=activeSettings(id)
  if(!dirty.current&&settings===old.current)return
  dirty.current=false;old.current=settings
  const {ctx,w:width,h}=setup(ref.current)
  const live=settings?.[4]&&findStep(id)?.waveBank
  const pos=draw?index/(total-1||1):live?settings![0]:w.position
  const main=large?h-72:h,mid=main*.5
  ctx.strokeStyle='#273642';ctx.lineWidth=1;ctx.beginPath()
  for(let i=1;i<16;i++)if(large||i%4===0){ctx.moveTo(i*width/16,0);ctx.lineTo(i*width/16,main)}
  for(let i=1;i<8;i++){ctx.moveTo(0,i*main/8);ctx.lineTo(width,i*main/8)}
  ctx.stroke()
  let frame=processed
  if(draw)frame=drag.current?.frame??frames[index]
  else if(live){
   for(let j=0;j<N;j++)pool[j]=readWave(live,j/N,10,pos,settings![1],settings![2])
   frame=pool
  }
  if(large&&!draw)paint(ctx,frames[Math.round(pos*(total-1))],width,mid,.8*mid,'#5b6575',1.2)
  paint(ctx,frame,width,mid,.8*mid,draw?'#ffb579':'#71e3c1',large?2:1.5)
  tag.current.textContent=(draw?'原始帧 ':live?'实时 ':'帧 ')+round(pos*(total-1)+1,2)+' / '+total
  if(!large)return
  ctx.fillStyle='#121c25';ctx.fillRect(0,main,width,h-main)
  const cols=Math.min(total,Math.max(1,Math.floor(width/48))),unit=width/cols
  for(let j=0;j<cols;j++){
   const k=cols===1?0:Math.round(j*(total-1)/(cols-1))
   const highlight=j===Math.round(pos*(cols-1))
   ctx.save();ctx.translate(j*unit,main)
   if(highlight){ctx.fillStyle='#223935';ctx.fillRect(0,4,unit-1,64)}
   ctx.translate(5,0);paint(ctx,frames[k],unit-11,32,18,highlight?'#8deacb':'#748392',1.2)
   ctx.font='10px Plex,monospace';ctx.fillStyle=highlight?'#8deacb':'#95a4b5';ctx.textAlign='center'
   ctx.fillText(String(k+1),unit/2-5,62);ctx.restore()
  }
 }
 useFrame(refresh,48)
 function begin(e:PointerEvent){
  if(!large||e.button!==0)return
  const canvas=ref.current!,rect=canvas.getBoundingClientRect()
  const height=rect.height-72,strip=e.clientY-rect.top>=height
  const x=(a:PointerEvent)=>clamp((a.clientX-rect.left)/rect.width)
  const y=(a:PointerEvent)=>clamp((.5-(a.clientY-rect.top)/height)*2.5,-1,1)
  const bin=(a:PointerEvent)=>Math.round(x(a)*(N-1))
  if(!strip&&!draw)return
  e.preventDefault()
  canvas.setPointerCapture(e.pointerId)
  if(!strip)drag.current={frame:frames[index].slice(),i:bin(e),y:y(e)}
  const move=(a:PointerEvent)=>{
   if(strip){
    const cols=Math.min(total,Math.max(1,Math.floor(rect.width/48)))
    const col=Math.min(cols-1,Math.floor(x(a)*cols))
    const position=cols===1?0:Math.round(col*(total-1)/(cols-1))/(total-1)
    set({...w,position},'frame');return
   }
   const d=drag.current!,i=bin(a),v=y(a)
   for(let j=Math.min(i,d.i);j<=Math.max(i,d.i);j++)d.frame[j]=i===d.i?v:d.y+(v-d.y)*(j-d.i)/(i-d.i)
   d.i=i;d.y=v;dirty.current=true
  }
  const done=(a:PointerEvent)=>{
   canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerup',done)
   canvas.removeEventListener('lostpointercapture',done);canvas.removeEventListener('pointercancel',done)
   const d=drag.current;drag.current=undefined;dirty.current=true
   if(d&&a.type==='pointerup'){
    const next=frames.slice();next[index]=d.frame
    set({...w,source:'custom',position:index/(total-1||1),asset:assetFromFrames('Draw · 手绘',next)})
   }
   S.lastAction=''
  }
  move(e)
  canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',done)
  canvas.addEventListener('lostpointercapture',done);canvas.addEventListener('pointercancel',done)
 }
 return <div class={'wt-display'+(draw?' draw':'')}>
  <canvas ref={ref} onPointerDown={begin} aria-label={draw?'手绘波表':'波表预览'}/>
  <span class="num" ref={tag}/>
 </div>
}

function WaveEditor(props:Props&{close:()=>void}){
 const {w,set,close}=props
 const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null)
 const [draw,drawing]=useState(false),[length,changeLength]=useState(0),[channel,changeChannel]=useState<Channel>('left')
 const [message,report]=useState(''),[error,failed]=useState(false)
 const frames=waveFrames(w),index=Math.round(w.position*(frames.length-1))
 const selectFrame=(oneBased:number)=>set({...w,position:(oneBased-1)/(frames.length-1||1)})
 useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
 const fail=(e:unknown)=>{report(e instanceof Error?e.message:String(e));failed(true)}
 const ok=(text:string)=>{report(text);failed(false)}
 const apply=(action:()=>WaveSpec,text:string)=>{
  try{set(action());drawing(false);ok(text)}catch(e){fail(e)}
 }
 async function load(file:File){
  try{
   if(file.size>24*1024*1024)throw Error('波表 WAV 大于 24 MiB')
   const asset=importWave(new Uint8Array(await file.arrayBuffer()),file.name,length,channel)
   if(!dialog.current?.open)return
   apply(()=>({...w,source:'custom',position:0,asset}),'已按原采样点载入 '+file.name)
  }catch(e){fail(e)}
 }
 function editFrames(remove:boolean){
  const next=frames.slice()
  if(remove)next.splice(index,1)
  else next.splice(index+1,0,frames[index])
  const position=Math.min(next.length-1,index+Number(!remove))/(next.length-1||1)
  set({...w,position,source:'custom',asset:assetFromFrames('Edit · 多帧',next)})
 }
 function save(){
  try{
   const file=exportWave(renderedFrames(w))
   download(file,'Partia - '+labelFor(w).replace(/\.wav$/i,'')+'.wav','audio/wav')
   ok('已导出处理后的整表，每帧 2048 点，单声道浮点 WAV')
  }catch(e){fail(e)}
 }
 const drag=(e:DragEvent)=>{e.preventDefault();e.stopPropagation()}
 return <dialog class="wt-window" ref={dialog} aria-label="波表编辑器"
  onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current)close()}}
  onDragEnter={drag} onDragOver={drag} onDrop={e=>{drag(e);const f=e.dataTransfer?.files[0];if(f)void load(f)}}>
  <article>
   <header class="row between modal-top">
    <h2 class="row"><Waves size={20}/>波表编辑器</h2>
    <div class="row">
     <button class={'mini'+(S.held!==undefined?' on':'')} onClick={()=>S.toggleHold()}>{S.held!==undefined?<Square size={13}/>:<Play size={13}/>}
      {S.held!==undefined?'松键':'试听'} {noteName(S.lastMidi)}</button>
     <IconButton name="撤销波表编辑" disabled={!S.history.length} click={()=>S.recover(true)}><Undo2 size={15}/></IconButton>
     <IconButton name="关闭波表编辑器" click={close}><X size={18}/></IconButton>
    </div>
   </header>
   <section class="dialog-inner">
    <div class="wt-main">
     <div class="wt-edit">
      <div class="row between">
       <span class="ellip">{labelFor(w)}</span>
       <div class="row gap3">
        <button class={'mini'+(draw?' on':'')} aria-pressed={draw} onClick={()=>{drawing(!draw);report('')}}><PenLine size={13}/>{draw?'结束手绘':'手绘'}</button>
        <IconButton name="复制波表帧" disabled={frames.length>=MAX_FRAMES} click={()=>editFrames(false)}><Copy size={15}/></IconButton>
        <IconButton name="删除波表帧" disabled={frames.length<2} click={()=>editFrames(true)}><Trash2 size={15}/></IconButton>
       </div>
      </div>
      <Display {...props} large draw={draw}/>
      <div class="row between wt-caption">
       <span>{draw?'画笔修改原始帧，松手应用。':'浅绿为处理结果，灰线为最近的原始帧。'}</span>
       <div class="row gap3">
        <IconButton name="上一波表帧" disabled={!index} click={()=>selectFrame(index)}><ChevronLeft size={14}/></IconButton>
        <NumberField label="波表帧号" value={index+1} min={1} max={frames.length} disabled={frames.length===1} step={1} set={selectFrame} format={i=>i+' / '+frames.length}/>
        <IconButton name="下一波表帧" disabled={index===frames.length-1} click={()=>selectFrame(index+2)}><ChevronRight size={14}/></IconButton>
       </div>
      </div>
     </div>
     <Params {...props}/>
    </div>
    <div class="wt-actions">
     <b>导入</b>
     <Select title="波表帧长" cls="tiny" value={length} options={lengths} set={changeLength}/>
     <Select title="波表声道" cls="tiny" value={channel} options={channels} set={changeChannel}/>
     <input hidden aria-label="选择波表文件" ref={input} type="file" accept=".wav,audio/wav" onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value=''
      if(file)void load(file)
     }}/>
     <button class="mini" onClick={()=>input.current?.click()}><Upload size={13}/>导入 WAV</button>
     <button class="mini" onClick={()=>apply(()=>({...w,source:'custom',position:0,asset:assetFromFrames('A · 谐波',[captureA(S.p)])}),'已从 A 的原始振幅与相位生成一帧')}>从 A 捕获</button>
    </div>
    <div class="wt-actions">
     <b>离线</b>
     <button class="mini" onClick={()=>apply(()=>bake(w,'current'),'当前插值位置已烘焙为单周期')}>烘焙当前帧</button>
     <button class="mini" onClick={()=>apply(()=>bake(w,'all'),'已处理所有帧，实时 Warp 已复位')}>烘焙整表</button>
     <button class="mini" onClick={()=>apply(()=>bake(w,'sweep'),'已生成 32 帧，调制波表位置即可重放变形')}>生成扫描表</button>
     <button class="mini" onClick={save}><Download size={13}/>导出波表 WAV</button>
    </div>
    <div class={'wt-info'+(message&&error?' error':'')} role="status">{message||'实时调制可接波表位置、频谱量和 Warp 量。离线按面板值处理，保留接线。生成扫描表会将两种变形从零扫到当前值。'}</div>
   </section>
  </article>
 </dialog>
}
export function WavePanel(props:Props){
 const [open,toggle]=useState(false)
 return <section class="wt-panel">
  <button class="wt-launch" aria-label="打开波表编辑器" onClick={()=>toggle(true)} title="手绘、导入、离线烘焙和导出">
   <Display {...props}/><span class="row between">编辑波表<Maximize2 size={13}/></span>
  </button>
  <Params {...props}/>
  {open&&<WaveEditor {...props} close={()=>toggle(false)}/>}
 </section>
}
