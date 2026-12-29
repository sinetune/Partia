import {useRef,useState} from 'preact/hooks'
import {ChevronLeft,ChevronRight,Plus,CloudUpload,FolderOpen,ArrowLeftRight,Repeat,RotateCcw,Shuffle,Play,Square,Pause,Snowflake,Waves,SlidersHorizontal,Maximize2,Blend,AudioLines,Scan,PenLine,MoveHorizontal,Dices,Waypoints,Link2,Link2Off} from 'lucide-preact'
import {S} from './studio'
import {Knob,Slider,Select,IconButton,Switch,NumberField,useFrame,useCanvas,setup,format,ms,pct,round,signed,type Opt} from './controls'
import {referenceRatio,detunePartial,randomize,type Wave,type Shape,type LFO,type Env,type Target,clamp,hz,dbToGain,gainToDb,noteName,partialName,includes,MAX_HARMONICS,ampFor,TAU,depthRange,destNames,colors as groupsColors} from '../dsp/model'
import {lfoVal} from '../dsp/math'

const mint='#6ee5c3',warm='#ffb078',lilac='#bea2ff'
const shapeOptions:Opt<Shape>[]=[['sine','正弦'],['triangle','三角'],['rise','上升'],['fall','下降'],['square','方波'],['random','随机'],['curve','自由曲线']]
const ds:Opt<Target>[]=['gain','pitch','morph','pan','position','index'].map(t=>[t as Target,destNames[t as Target]])
const colors={grid:'#25303a',tick:'#85939f',fg:'#c0ced3',base:'#10161d'}
export function grid(c:CanvasRenderingContext2D,w:number,h:number,cols=8,rows=4,pad=0){
 c.save()
 c.lineWidth=.8;c.strokeStyle=colors.grid
 c.beginPath()
 for(let i=0;i<=cols;i++){const x=pad+Math.round((w-2*pad)*i/cols)+.5;c.moveTo(x,pad);c.lineTo(x,h-pad)}
 for(let j=0;j<=rows;j++){const y=pad+Math.round((h-2*pad)*j/rows)+.5;c.moveTo(pad,y);c.lineTo(w-pad,y)}
 c.stroke();c.restore()
}
const waveButtons:Record<Wave,string>={saw:'锯齿波',sine:'正弦波',square:'方波',triangle:'三角波',pluck:'拨弦',hollow:'空心',clear:'清空振幅'}
export function drawWave(type:Wave){
 S.mutate(p=>{for(let i=0;i<p.limit;i++){const a=p.partials[i];a.amp=ampFor(type,a.id);a.phase=type==='triangle'&&a.id%4===3?180:0}
   if(type==='clear')for(const item of p.partials)item.amp=0
 },'',true)
}
function Playing(){
 const ref=useRef<HTMLCanvasElement>(null)
 const point=useRef(-1)
 useFrame(()=>{
  const canvas=ref.current
  if(!canvas)return
  const {ctx:c,w,h}=setup(canvas)
  const show=S.audio.visual,active=S.g.id
  grid(c,w,h,10,4)
  c.font='10px Plex,monospace'
  const xx=(f:number)=>12+Math.log(Math.max(20,f)/20)/Math.log(1000)*(w-23)
  for(const f of [30,100,300,1000,3000,10000]){
   c.fillStyle='#a0b0bf';c.textAlign='center';c.fillText(f>=1000?f/1000+'k':String(f),xx(f),h-6)
  }
  if(!show||!S.audio.active){
   c.textAlign='center';c.font='12px Space,Microsoft YaHei,sans-serif';c.fillStyle='#95a8b9'
   c.fillText('按住琴键查看分音',w*.5,h*.48)
   return
  }
  let i=0,nearest=18,label=''
  for(const layer of S.plan.layers){
   const a=layer.g.id===active,col=groupsColors[layer.g.color]
   c.globalAlpha=a?1:.54
   for(const id of layer.ids){
    const f=show[i++],amp=show[i++];i++
    if(!Number.isFinite(amp)||f>20500||amp<.00025)continue
    const cx=xx(f),db=gainToDb(amp),y=h-18-clamp(1+db/72)*(h-32)
    c.fillStyle=col;c.fillRect(cx-1,y,a?3:1.5,h-18-y)
    if(a){c.fillStyle='#d7fff4';c.fillRect(cx-1,y,3,2)}
    const d=Math.abs(point.current-cx)
    if(point.current>=0&&d<nearest){nearest=d;label=layer.g.name+' · '+partialName(id)+'   '+round(f,1)+' Hz   '+round(db,1)+' dB'}
   }
  }
  c.globalAlpha=1;c.textAlign='left';c.fillStyle='#cae8e3'
  c.fillText(label||noteName(S.meter.note)+'  ·  '+S.meter.oscillators+' OSC',7,13)
 },38)
 return <div class="a-graph well"><canvas ref={ref} title="最近琴键的振荡器状态，含仅发送组，不包含调制边带" onPointerMove={e=>point.current=e.offsetX} onPointerLeave={()=>point.current=-1}/></div>
}
function AEditor(){
 const {p,g}=S
 const [mode,setMode]=useState<'amp'|'phase'|'ratio'>('amp')
 const [monitor,showMonitor]=useState(false)
 const [policy,setPolicy]=useState<'draw'|'pick'>('draw')
 const [shape,setShape]=useState('编辑波形')
 const span=Math.min(p.partials.length,S.columns),start=clamp(S.rangeStart,0,p.partials.length-span)
 const chosen=p.partials.find(a=>a.id===S.focused)??p.partials[0]
 const marker=useRef<HTMLDivElement>(null)
 const cRef=useCanvas(canvas=>{
  const {ctx:c,w,h}=setup(canvas)
  if(w<50||h<40)return
  const left=32,bottom=h-22,top=12,area=w-left-7,bw=area/span,H=bottom-top
  c.font='10px "Plex",monospace';c.textAlign='right';c.textBaseline='middle'
  for(let t=0;t<=4;t++){
   const yy=top+t/4*H
   c.fillStyle=colors.tick
   c.fillText(mode==='amp'?['0','−15','−30','−45','−60'][t]:mode==='phase'?['180','90','0','−90','−180'][t]:['+100','+50','0','−50','−100'][t],left-7,yy)
   c.fillStyle=t===2&&mode!=='amp'?'#40505a':colors.grid;c.fillRect(left,Math.round(yy),area,1)
  }
  const labelStep=2**Math.ceil(Math.log2(Math.max(1,29/bw)))
  for(let k=0;k<span;k++){
   const a=p.partials[start+k],x=left+k*bw,b=includes(g,a.id),fc=chosen.id===a.id,selected=S.selection.includes(a.id)
   if(k%4===0){c.fillStyle='#25313977';c.fillRect(Math.floor(x),top,1,H)}
   if(fc||selected){c.fillStyle=selected?'#ae91f52d':'#c6ffed11';c.fillRect(x,top-4,bw,H+4)}
   const v=mode==='amp'?clamp(1+gainToDb(a.amp)/60):mode==='phase'?clamp(.5+a.phase/360):clamp(.5+6*Math.log2(a.ratio/referenceRatio(a)))
   const base=mode==='amp'?bottom:bottom-H*.5,yy=bottom-v*H
   const size=Math.max(1,bw*(span>=64?.69:.63))
   const bar=c.createLinearGradient(0,top,0,bottom)
   const col=selected?'#c6a9ff':a.id>512?'#ffc084':fc?'#dcfff9':b?'#6af4cc':'#55c9b2'
   bar.addColorStop(0,col);bar.addColorStop(1,b?'#258c7899':'#1b59589c')
   c.fillStyle=bar
   c.fillRect(x+(bw-size)/2,base,size,yy-base)
   c.fillStyle=col
   if(v>.001||mode!=='amp')c.fillRect(x+(bw-size)/2,yy-1,size,Math.min(2.2,bw))
   if(k===0||(k+1)%labelStep===0&&k>Math.max(1,10/bw)){
    c.fillStyle=fc?'#d6fff5':colors.tick;c.textAlign='center'
    c.fillText(a.id>512?partialName(a.id):String(a.id),Math.min(w-10,x+bw*.5),h-10)
   }
  }
 },[p.partials,g,span,start,S.focused,S.selection,mode])
 function location(ev:PointerEvent){
  const b=cRef.current!.getBoundingClientRect()
  const k=clamp(Math.floor((ev.clientX-b.left-32)/(b.width-39)*span),0,span-1)+start
  return {k,v:clamp((b.bottom-22-ev.clientY)/(b.height-34))}
 }
 function startEdit(e:PointerEvent){
  e.preventDefault()
  const el=cRef.current!
  el.setPointerCapture(e.pointerId)
  let before=location(e),last=before
  const sel=policy==='pick'||e.shiftKey,old=e.ctrlKey?S.selection:[]
  const write=(pos:typeof before)=>{
   S.focused=p.partials[pos.k].id
   if(sel){
    const range=p.partials.slice(Math.min(before.k,pos.k),Math.max(before.k,pos.k)+1).map(a=>a.id)
    S.selection=[...new Set([...old,...range])];S.notify()
   }else{
    S.selection=[]
    S.mutate(p=>{
     const a=Math.min(last.k,pos.k),b=Math.max(last.k,pos.k)
     for(let i=a;i<=b;i++){
      const item=p.partials[i];if(!item)continue
      const y=pos.k===last.k?pos.v:last.v+(pos.v-last.v)*(i-last.k)/(pos.k-last.k)
      if(mode==='amp')item.amp=e.button===2||y<.014?0:dbToGain(60*(y-1))
      else if(mode==='phase')item.phase=e.button===2?0:round((y-.5)*360,1)
      else detunePartial(item,e.button===2?0:(y-.5)*200)
     }
    },'painting',mode==='ratio')
    S.notify()
   }
   last=pos
  }
  const move=(ev:PointerEvent)=>write(location(ev))
  const up=()=>{
   el.removeEventListener('pointermove',move);el.removeEventListener('lostpointercapture',up)
   S.lastAction=''
   if(!sel&&mode==='amp'&&S.p.partials.some((a,i)=>!!a.amp!==!!p.partials[i]?.amp))S.prepare(false,false)
  }
  write(before)
  el.addEventListener('pointermove',move);el.addEventListener('lostpointercapture',up)
 }
 return <section class="panel source-a">
  <div class="panel-top"><div class="title"><span class="source-tag">A</span>手绘分音</div>
   <div class="row gap5">
    <label class="select tiny"><select aria-label="波形模板" value="" onChange={e=>{const val=e.currentTarget.value as Wave;if(val){drawWave(val);setShape(waveButtons[val])}e.currentTarget.value=''}}>
     <option value="" disabled>{shape}</option>{Object.entries(waveButtons).map(([k,v])=><option value={k}>{v}</option>)}
    </select><ChevronRight size={12} style={{transform:'rotate(90deg)'}}/></label>
    <IconButton name={'随机'+(S.selection.length?'选中':'')+'分音'+({amp:'强度',phase:'相位',ratio:'频偏'}[mode])} disabled={monitor} click={()=>S.mutate(p=>randomize(p.partials,mode,S.selection),'',mode!=='phase')}><Dices/></IconButton>
   </div>
  </div>
  <div class="subtools row between">
   <div class="segment">{(['amp','phase','ratio'] as const).map((k,i)=><button onClick={()=>{setMode(k);showMonitor(false)}} class={!monitor&&mode===k?'selected':''}>{['振幅','相位','频偏'][i]}</button>)}<button class={monitor?'selected':''} onClick={()=>showMonitor(true)} title="最近演奏的音符，各分音组的实际振幅和频率">发声</button></div>
   <div class="row gap3">
    <IconButton active={policy==='draw'} name="画笔 · 右键擦除" click={()=>{showMonitor(false);setPolicy('draw')}}><PenLine/></IconButton>
    <IconButton active={policy==='pick'} name="框选分音 · Shift 拖动" click={()=>{showMonitor(false);setPolicy('pick')}}><Scan/></IconButton>
    <IconButton name="添加自由分音" click={()=>{S.focused=0;S.open('free')}}><Plus/></IconButton>
   </div>
  </div>
  {monitor?<Playing/>:<div class="a-graph well">
   <canvas ref={cRef} data-qa="harmonics" onPointerDown={e=>startEdit(e)} onContextMenu={e=>e.preventDefault()} title="纵向拖动手绘，右键复位，Shift 框选"/>
   {!!S.selection.length&&<button class="picked" onClick={()=>S.open('split')}>分组 · {S.selection.length} 根</button>}
  </div>}
  <div class="partial-line row between">
   <button class="id-flag num" onClick={()=>S.open('free')} title="分音详情">{partialName(chosen.id)}</button>
   <NumberField label="分音频率 Hz" value={chosen.ratio*hz(p.ref)} min={1} max={22000} step={.01} unit=" Hz" set={v=>S.mutate(p=>{const a=p.partials.find(a=>a.id===chosen.id)!;a.ratio=v/hz(p.ref);delete a.anchor},'partialHz',true)}/>
   <NumberField label="分音增益 dB" value={gainToDb(chosen.amp)} min={-96} max={6} step={.1} unit=" dB" format={v=>v<=-96?'−∞ dB':round(v,1)+' dB'} set={v=>S.mutate(p=>{p.partials.find(a=>a.id===chosen.id)!.amp=dbToGain(v)},'partialGain',true)}/>
   <NumberField label="分音初相位" value={chosen.phase} min={-180} max={180} step={1} unit="°" set={v=>S.mutate(p=>{p.partials.find(a=>a.id===chosen.id)!.phase=v},'partialPhase')}/>
  </div>
  <div class="row between a-zoom">
   <Select title="谐波总数" cls="tiny" options={[16,32,64,128,256,512].map(i=>[i,i+' 根'])} value={p.limit} set={v=>S.resize(v)}/>
   <div class="row gap3">
    <IconButton name="前一页分音" disabled={!start} click={()=>{S.rangeStart=Math.max(0,start-span);S.notify()}}><ChevronLeft/></IconButton>
    <Select title="分音视野" cls="tiny" value={S.columns} set={v=>{S.columns=v;S.rangeStart=0;S.notify()}} options={[[16,'16 / 页'],[32,'32 / 页'],[64,'64 / 页'],[128,'128 / 页'],[544,'全览']]}/>
    <IconButton name="后一页分音" disabled={start+span>=p.partials.length} click={()=>{S.rangeStart=Math.min(p.partials.length-span,start+span);S.notify()}}><ChevronRight/></IconButton>
   </div>
  </div>
 </section>
}

function BEditor(){
 const {p,clip,bank}=S,overlay=useRef<HTMLDivElement>(null),value=useRef<HTMLSpanElement>(null)
 const ref=useCanvas(canvas=>{
  const {w,h,ctx:c}=setup(canvas)
  if(!clip||!bank||w<4||h<4)return
  const {pcm}=clip,ww=Math.round(w),hh=Math.round(h),bands=bank.bands
  const area=hh*.69
  // Band energy and real analysis tracks share a log-frequency projection.
  const img=new Float32Array(ww*Math.ceil(area))
  const logRange=Math.log(20000/35)
  for(let x=0;x<ww;x++){
   const t=Math.floor(bank.origin+bank.step*x/ww)
   for(let i=1;i<bank.stride;i++){
    const k=t*bank.stride+i,f=bank.freq[k]*hz(p.ref),a=bank.amp[k]
    if(!(f>=30&&a>.00005))continue
    const y=(1-Math.log(f/35)/logRange)*area
    for(let dy=-6;dy<=6;dy++){
     const row=Math.round(y)+dy
     if(row>=0&&row<area)img[row*ww+x]+=a*Math.exp(-Math.abs(row-y)*1.13)
    }
   }
   for(let i=0;i<bands;i++){
    const amp=bank.noise[t*bands+i]
    const y=area-(i+1)*area/(bands+1)
    for(let j=Math.max(0,Math.floor(y-area*.12));j<Math.min(area,y+area*.12);j++){
     img[j*ww+x]+=amp*.38*(1-Math.abs(y-j)/(area*.12))*(.35+.65*Math.abs(Math.sin(x*99.1+j*7.15)))
    }
   }
  }
  const heat=document.createElement('canvas');heat.width=ww;heat.height=Math.ceil(area)
  const hc=heat.getContext('2d')!,pixels=hc.createImageData(ww,heat.height)
  const stops=[[15,20,27],[45,32,42],[105,49,43],[172,71,38],[245,131,62],[255,190,108],[255,232,194]]
  for(let i=0;i<img.length;i++){
   const v=clamp(Math.log1p(img[i]*620)/Math.log(310))*5.999
   const n=v|0
   for(let j=0;j<3;j++)pixels.data[i*4+j]=stops[n][j]+(v-n)*(stops[n+1][j]-stops[n][j])
   pixels.data[i*4+3]=255
  }
  hc.putImageData(pixels,0,0);c.drawImage(heat,0,0,w,area)
  const mid=area+(h-area)*.5
  c.fillStyle='#19191c';c.fillRect(0,area,w,h-area);c.fillStyle='#674532';c.fillRect(0,mid,w,1)
  let pk=.001
  for(const x of pcm)pk=Math.max(pk,Math.abs(x))
  c.fillStyle='#ffb375'
  for(let i=0;i<ww;i++){
   let floor=0,ceil=0
   for(let k=Math.floor(i*pcm.length/ww);k<(i+1)*pcm.length/ww;k++){
    const v=pcm[k];floor=Math.min(floor,v);ceil=Math.max(ceil,v)
   }
   const b=(h-area)*.43/pk
   c.fillRect(i,mid-ceil*b,.9,Math.max(.6,b*(ceil-floor)))
  }
  for(let i=1;i<8;i++){c.fillStyle='#ded8c817';c.fillRect(w*i/8,0,1,h)}
  c.font='10px Plex,monospace';c.textBaseline='top'
  c.fillStyle='#0f1119a0';c.fillRect(w-58,5,52,16);c.fillStyle='#ffe3c9';c.textAlign='right'
  c.fillText(bank.duration.toFixed(2)+' s',w-10,8)
 },[bank,clip,p.ref])
 const livePos=()=>!p.frozen&&S.audio.active&&S.meter.notes?S.meter.position:p.position
 useFrame(()=>{
  const v=livePos()
  if(overlay.current)overlay.current.style.left=(v*100)+'%'
  if(value.current)value.current.innerText=(v*(bank?.duration||0)).toFixed(2)+' s'
 },25)
 function scrub(e:PointerEvent){
  if(!bank)return
  e.preventDefault()
  const node=e.currentTarget as HTMLDivElement
  node.setPointerCapture(e.pointerId)
  const seek=(ev:PointerEvent)=>{
   const b=node.getBoundingClientRect(),pos=clamp((ev.clientX-b.left)/b.width)
   S.mutate(p=>{p.position=pos},'position');S.audio.seek(pos)
  }
  seek(e)
  node.addEventListener('pointermove',seek)
  node.addEventListener('lostpointercapture',()=>{node.removeEventListener('pointermove',seek);S.lastAction=''},{once:true})
 }
 const notes:Opt<number>[] = Array.from({length:128},(_,k)=>[k,noteName(k)])
 return <section class="panel source-b">
  <div class="panel-top"><div class="title"><span class="source-tag">B</span>音频重合成</div>
   <div class="row gap5">
    <IconButton name="内置素材" click={()=>S.open('material')}><Waves/></IconButton>
    <button class="action compact amber" onClick={()=>S.clipInput?.click()}><CloudUpload/>导入</button>
   </div>
  </div>
  <div class="subtools row between">
   <button class="fname num" onClick={()=>S.open('material')} title="切换 B 素材">{clip?.name??'正在载入…'}</button>
   <div class="row gap3">
    {(['original','resynth'] as const).map((v,j)=><button class={'preview-btn'+(S.preview===v?' lit':'')} disabled={!bank} onClick={()=>S.listen(v)} title={j?'对比未经过组处理的 B 重合成':'对比原始采样'}>{S.preview===v?<Square/>:<Play/>}{j?'重构':'原声'}</button>)}
   </div>
  </div>
  <div class="b-graph well" data-qa="scrub" onPointerDown={e=>scrub(e)} title="拖动时间游标 · 将本地音频拖到这里导入">
   <canvas ref={ref}/>
   <div class="time-marker" ref={overlay} style={{left:p.position*100+'%'}}/>
   {S.analyzing&&<div class="working"><span class="spinner"/>分音跟踪中</div>}
   {!bank&&!S.analyzing&&<button class="empty" onClick={()=>S.clipInput?.click()}>拖入 WAV 或选择文件</button>}
  </div>
  <div class="row partial-line between">
   <div class="row gap5">
    <button class={'preview-btn freeze'+(p.frozen?' lit':'')} title="冻结当前音色，振荡相位继续前进" onClick={()=>S.freeze()}><Snowflake/>{p.frozen?'已冻结':'冻结'}</button>
    <IconButton active={p.loop} click={()=>S.mutate(p=>{p.loop=!p.loop})} name={p.loop?'循环播放 · 点击切换为单次':'单次播放 · 点击循环'}><Repeat/></IconButton>
    <IconButton name="回到采样开头" click={()=>{S.mutate(p=>{p.position=0});S.audio.seek(0)}}><RotateCcw/></IconButton>
   </div>
   <span ref={value} class="num small">{format(p.position*(bank?.duration||0),' s')}</span>
  </div>
  <div class="row between b-bottom">
   <div class="row gap5">根音 <Select title="原始音高对应的琴键" value={p.ref} set={v=>S.mutate(p=>{p.ref=v},'ref',true)} options={notes} cls="tiny"/></div>
   <div class="row gap3">速度 <NumberField label="速度倍率，负值倒放" value={p.speed} min={-2} max={2} step={.01} unit="×" set={v=>S.mutate(p=>{p.speed=v},'speed')}/></div>
   <div class="row gap3">残差 <NumberField label="噪声残差，范围 0–1" value={p.noise} min={0} max={1} format={pct} step={.01} set={v=>S.mutate(p=>{p.noise=v},'noise')}/></div>
  </div>
 </section>
}
function Morph(){
 const {p,g}=S
 const set=(v:number)=>S.mutate(p=>{p.morph=v},'morph')
 return <section class="morph">
  <div class="morph-top"><Blend size={16}/>主变形</div>
  <Knob label="主 Morph" min={0} max={1} step={.001} init={.5} value={p.morph} set={set} format={v=>Math.round(v*100)+'%'} big motion={()=>S.audio.active&&S.meter.notes?S.meter.amount:p.morph}/>
  <div class="row endpoints">
   <button class="a-chip" onClick={()=>set(0)} title="完全手绘">A</button>
   <button class="num center-chip" onClick={()=>set(.5)} title="设为 50%">50%</button>
   <button class="b-chip" onClick={()=>set(1)} title="完全重合成">B</button>
  </div>
  <button class={'motion-button'+(p.master.depth!==0&&p.master.active?' lit':'')} onClick={()=>S.open('shape')} title="全局 LFO 与 Morph 自动变化"><Waves size={15}/>{p.master.active&&p.master.depth?'自动变形中':'自动变形'}</button>
  {(!g.follow||g.source)&&<span class="follow-info">{g.source?'当前组接收前级':g.name+' 已固定 '+pct(g.morph)}</span>}
 </section>
}
export function Sources(){return <div class="sources"><AEditor/><Morph/><BEditor/></div>}

export function EnvGraph({env,set}:{env:Env;set:(v:Partial<Env>)=>void}){
 const scale=(v:number)=>clamp(Math.log(1+v*80)/Math.log(1+80*5))
 const decode=(v:number)=>(Math.exp(clamp(v)*Math.log(401))-1)/80
 function coords(w:number,h:number){
  return {A:8+(w-16)*.27*scale(env.a),D:8+(w-16)*(.29+.25*scale(env.d)),S:h-9-(h-19)*env.s,R:8+(w-16)*(.72+.28*scale(env.r))}
 }
 const ref=useCanvas(canvas=>{
  const {ctx:c,w,h}=setup(canvas);if(w<50||h<30)return
  const {A,D,S:y,R}=coords(w,h),sus=w*.68
  grid(c,w,h,10,3)
  c.fillStyle='#68e4c507';c.fillRect(D,0,sus-D,h)
  c.lineWidth=1.9;c.strokeStyle=mint;c.beginPath();c.moveTo(8,h-9);c.lineTo(A,10);c.quadraticCurveTo((A+D)*.5,y,D,y);c.lineTo(sus,y);c.quadraticCurveTo((sus+R)/2,h-9,R,h-9);c.lineTo(w-5,h-9);c.stroke()
  const grd=c.createLinearGradient(0,0,0,h);grd.addColorStop(0,'#58eab748');grd.addColorStop(1,'#58eab708');c.fillStyle=grd;c.lineTo(w-5,h);c.lineTo(8,h);c.fill()
  for(const [x,v] of [[A,10],[D,y],[sus,y],[R,h-9]]){
   c.beginPath();c.arc(x,v,3.2,0,TAU);c.fillStyle='#17212a';c.fill();c.stroke()
  }
 },[env])
 const drag=(e:PointerEvent)=>{
  const node=ref.current!,b=node.getBoundingClientRect(),w=b.width,h=b.height
  const {A,D,R}=coords(w,h),x=e.clientX-b.left
  const i=x<(A+D)/2?0:x<(D+w*.68)/2?1:x<(w*.68+R)/2?2:3
  const move=(e:PointerEvent)=>{
   const t=(e.clientX-b.left-8)/(w-16),s=round(clamp((b.bottom-9-e.clientY)/(h-19)),3)
   if(i===0)set({a:round(decode(t/.27),3)})
   if(i===1)set({d:round(decode((t-.29)/.25),3),s})
   if(i===2)set({s})
   if(i===3)set({r:round(decode((t-.72)/.28),3)})
  }
  node.setPointerCapture(e.pointerId);move(e);node.addEventListener('pointermove',move)
  node.addEventListener('lostpointercapture',()=>node.removeEventListener('pointermove',move),{once:true})
 }
 return <div class="well envelope-graph"><canvas ref={ref} onPointerDown={e=>drag(e)} title="拖动四个控制点调整包络"/></div>
}
import {LfoGraph,randomSmoothing} from './curve'
export {LfoGraph}
export function ModPanels(){
 const {g}=S,o=g.lfo,env=g.env
 const change=(v:Partial<LFO>)=>S.edit(g=>Object.assign(g.lfo,v),'lfo'+Object.keys(v)[0])
 const envelopeChange=(v:Partial<Env>)=>S.edit(g=>Object.assign(g.env,v),'env'+Object.keys(v)[0])
 const [a,b,step,unit,def]=depthRange[o.target]
 if(g.grid)return <div class="panel grid-custom-note"><Waypoints size={26}/><b>{g.name} · 组内节点</b><span>包络和 LFO 已独立接线，可在节点图里选择并编辑。</span><button class="action live" onClick={()=>{S.view='grid';S.notify()}}>打开 {g.grid.nodes.length} 个节点</button></div>
 return <div class="mod-panels">
  <section class="panel env-panel">
   <div class="panel-top">
    <div class="title"><AudioLines size={17}/>振幅包络</div><div class="mod-note"><span class="dot" style={{background:'var(--group)'}}/>{g.name}</div>
   </div>
   <EnvGraph env={env} set={envelopeChange}/>
   <div class="knob-row">
    {(['a','d','s','r'] as const).map((k,i)=><Knob key={k} label={['起音 A','衰减 D','保持 S','释放 R'][i]} value={env[k]} min={k==='s'?0:.001} max={k==='s'?1:5} step={k==='s'?.01:.001} init={[.012,.44,.81,.28][i]} format={k==='s'?pct:ms} set={n=>envelopeChange({[k]:n})} log={k!=='s'}/>)}
   </div>
  </section>
  <section class="panel lfo-panel">
   <div class="panel-top">
    <div class="title"><Switch toggle={()=>change({active:!o.active})} active={o.active} name="启用本组 LFO 路由"/>LFO</div>
    <div class="row gap5">
     <Select cls="tiny" title="LFO 波形" value={o.shape} options={shapeOptions} set={v=>change({shape:v})}/>
     <span class="arrow">→</span>
     <Select cls="tiny" title="LFO 目标" value={o.target} options={ds} set={v=>change({target:v,depth:depthRange[v][4],active:true})}/>
    </div>
   </div>
   <LfoGraph o={o} set={change}/>
   <div class="knob-row">
    <Knob label="速率" value={o.rate} min={.02} max={30} log step={.01} init={1} unit=" Hz" set={v=>change({rate:v})}/>
    <Knob label="深度" value={o.depth} min={a} max={b} step={step} init={def} unit={unit} format={unit?undefined:pct} set={v=>change({depth:v})}/>
    <Knob label="起始相位" value={o.phase} min={0} max={360} init={0} step={1} unit="°" set={v=>change({phase:v})}/>
    <Knob label="分音相差" value={o.step} min={-180} max={180} init={0} step={1} unit="°" set={v=>change({step:v})}/>
    {o.shape==='random'&&<Knob {...randomSmoothing(o,change)}/>}
    <div class="lfo-flags"><button class={o.retrigger?'mini on':'mini'} title="按键时重新触发" onClick={()=>change({retrigger:!o.retrigger})}>重触发</button><button class={o.once?'mini on':'mini'} onClick={()=>change({once:!o.once})}>单次</button></div>
   </div>
  </section>
 </div>
}
export function Editor(){return <main class="editor"><Sources/><ModPanels/></main>}
export {shapeOptions}

