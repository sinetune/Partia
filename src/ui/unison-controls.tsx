import {useLayoutEffect,useRef,useState} from 'preact/hooks'
import {Dices,RotateCcw,SlidersHorizontal,X} from 'lucide-preact'
import {defaultHz,defaultSeed,distribute,voiceCents,voicePhase,type Unison,type UnisonMode,type VoiceEdit} from '../dsp/unison'
import {IconButton,NumberField,Select,Slider,pct,round,signed,type NumberProps,type Opt} from './controls'

const modes:Opt<UnisonMode>[]=[
 ['classic','Classic · 经典'],['blurred','Blurred · 弥散'],['uniform','Uniform · 均匀'],
 ['random','Random · 随机'],['hz','Hz · 固定频差']
]
const help:Record<UnisonMode,string>={
 classic:'音高和声像从左到右对称展开，沿用旧音色的起始相位。',
 blurred:'每层的各根分音有不同的失谐量，形成弥散的拍频。',
 uniform:'音分等距，左右交错，各层起始相位在一周内均匀分布。',
 random:'各层独立分配音高、声像和相位。掷骰子换一组，保存音色可保留结果。',
 hz:'所有分音平移相同的 Hz 数。换八度演奏时，层间频差保持不变。'
}
type Props={u:Unison;firstId:number;edit:(v:Partial<Unison>,tag?:string)=>void}
function Control(p:NumberProps){
 return <div class="ge-control"><div class="row between"><span>{p.label}</span><NumberField {...p}/></div><Slider mini {...p}/></div>
}
function Mode({u,edit}:Props){
 const mode=u.mode??'classic'
 return <div class="row uni-mode" title={help[mode]}>
  <Select cls="tiny" title="齐奏模式" options={modes} value={mode} set={mode=>edit({mode},'')}/>
  {(mode==='random'||mode==='blurred')&&<IconButton name="重新分布齐奏" click={()=>edit({seed:((u.seed??defaultSeed)*25173+13849)&65535},'')}><Dices size={15}/></IconButton>}
 </div>
}
function Spread({u,firstId}:Props){
 const {voices}=distribute(u),hz=u.mode==='hz'
 const pitches=voices.map(v=>hz?v.hz:voiceCents(v,firstId))
 const max=Math.max(1,...pitches.map(Math.abs))
 return <svg class="uni-map" viewBox="0 0 200 48" aria-label="各层首根分音的音高与声像" role="img">
  <path d="M4 24H196" stroke="#5f5044" stroke-dasharray="2 3"/>
  {voices.map((v,i)=>{
   const x=100+(i-(voices.length-1)/2)*184/voices.length,y=24-18*pitches[i]/max
   return <g key={i} opacity={v.gain<=-96?.24:1}>
    <path d={'M'+x+' 24V'+y} stroke="var(--amber)" stroke-width="3" stroke-linecap="round"/>
    <circle cx={x} cy={y} r="3.5" fill={v.pan<-.01?'var(--teal)':v.pan>.01?'var(--violet)':'var(--amber)'}/>
   </g>
  })}
 </svg>
}
export function UnisonPanel(props:Props){
 const {u,edit}=props,[open,setOpen]=useState(false)
 const manual=u.voices?.slice(0,u.count).filter(v=>v.pan!==undefined||v.phase!==undefined||v.gain!==undefined||
  (u.mode==='hz'?v.hz:v.cents)!==undefined).length??0
 return <div class="uni">
  <div class="row between"><b>Unison · 齐奏</b><Select cls="tiny" title="齐奏层数" options={[1,2,3,4,5,6,7,8].map(i=>[i,i===1?'关闭':i+' 层'])} value={u.count} set={count=>edit({count},'')}/></div>
  {u.count>1&&<>
   <Mode {...props}/>
   <button class="uni-preview" aria-label="逐层精调" onClick={()=>setOpen(true)} title="柱高表示音高偏移，绿为左、紫为右。点击编辑各层">
    <Spread {...props}/>
    <span class="row"><SlidersHorizontal size={13}/>逐层精调{manual>0&&<small>已调 {manual} 层</small>}</span>
   </button>
   {u.mode==='hz'
    ?<Control label="频移 ±" value={u.hz??defaultHz} min={0} max={100} init={defaultHz} unit=" Hz" step={.01} set={hz=>edit({hz})}/>
    :<Control label="失谐 ±" value={u.detune} min={0} max={100} init={12} unit=" ct" step={.1} set={detune=>edit({detune})}/>}
   <Control label="立体声宽度" value={u.width} min={0} max={1} init={.8} format={pct} set={width=>edit({width})}/>
   <Control label="初相位分散" value={u.phase} min={0} max={1} init={.6} format={pct} set={phase=>edit({phase})}/>
   {open&&<VoiceTable {...props} close={()=>setOpen(false)}/>}
  </>}
 </div>
}

function VoiceTable(props:Props&{close:()=>void}){
 const {u,edit,firstId,close}=props,dialog=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
 const mode=u.mode??'classic',hz=mode==='hz',{voices}=distribute(u)
 function change(i:number,key?:keyof VoiceEdit,value?:number){
  const list=Array.from({length:Math.max(i+1,u.voices?.length??0)},(_,j)=>({...u.voices?.[j]}))
  if(!key)list[i]={}
  else if(value===undefined)delete list[i][key]
  else list[i][key]=value
  while(list.length&&!Object.keys(list[list.length-1]).length)list.pop()
  edit({voices:list.length?list:undefined},value===undefined?'':'uni-'+i+key)
 }
 function field(i:number,key:keyof VoiceEdit,p:Omit<NumberProps,'set'>,scale=1){
  const pinned=u.voices?.[i]?.[key]!==undefined
  return <div class={'uni-cell'+(pinned?' pinned':'')} onContextMenu={e=>{
   e.preventDefault();if(pinned)change(i,key)
  }}>
   <NumberField {...p} label={'第 '+(i+1)+' 层'+p.label} set={x=>change(i,key,x/scale)}/>
  </div>
 }
 return <dialog ref={dialog} class="uni-window" aria-label="齐奏逐层精调"
  onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current)close()}}>
  <article>
   <header class="row between modal-top">
    <h2>逐层精调 <small>UNISON × {u.count}</small></h2>
    <IconButton name="关闭逐层精调" click={close}><X size={18}/></IconButton>
   </header>
   <section class="dialog-inner">
    <div class="row between"><Mode {...props}/><button class="mini" disabled={!u.voices} onClick={()=>edit({voices:undefined},'')}><RotateCcw size={13}/>全部跟随</button></div>
    <p class="hint">{help[mode]}</p>
    <div class="uni-table">
     <div class="uni-row uni-head"><span>层</span><span>音高 · {hz?'Hz':'ct'}</span><span>声像 · %</span><span>相位 · °</span><span>增益 · dB</span><span/></div>
     {voices.map((v,i)=>{
      const pitch=hz?v.hz:voiceCents(v,firstId),phase=voicePhase(v,i,0)*360
      return <div class="uni-row" key={i}>
       <span class="num">{String(i+1).padStart(2,'0')}</span>
       {field(i,hz?'hz':'cents',{label:'音高',value:pitch,min:hz?-100:-1200,max:hz?100:1200,step:.01,format:x=>signed(x)})}
       {field(i,'pan',{label:'声像',value:v.pan*100,min:-100,max:100,step:.1,format:x=>Math.abs(x)<.05?'C':(x<0?'L ':'R ')+round(Math.abs(x),1)},100)}
       {field(i,'phase',{label:'相位',value:phase,min:-180,max:180,step:.1,format:x=>signed(x,1)})}
       {field(i,'gain',{label:'增益',value:v.gain,min:-96,max:12,step:.1,format:x=>x===-96?'−∞':signed(x,1)})}
       <IconButton name={'第 '+(i+1)+' 层恢复跟随'} disabled={!Object.keys(u.voices?.[i]??{}).length} click={()=>change(i)}><RotateCcw size={14}/></IconButton>
      </div>
     })}
    </div>
    <p class="hint">拖动或点击数值，按 Shift 微调。<strong>橙色数值已固定</strong>，右键恢复跟随。声像负左正右。<br/>音高和相位显示首根分音的偏移，固定后应用于该层所有分音。音分和 Hz 分开保存。</p>
   </section>
  </article>
 </dialog>
}
