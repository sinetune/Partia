import {Plus,X} from 'lucide-preact'
import {chordPreset,chordPresets,MAX_CHORD_TONES,type Chord} from '../dsp/chord'
import {IconButton,NumberField,Select,pct,signed,type Opt} from './controls'
import {S} from './studio'

const names=['1','♭2','2','♭3','3','4','♯4','5','♭6','6','♭7','7']
const pc=(n:number)=>((n%12)+12)%12
const modes:Opt<Chord['mode']>[]=[['stack','叠加音程'],['snap','吸附和弦音']]
const options=chordPresets.map(([label],i)=>[i,label] as Opt<number>)

export function ChordPlot({fx,wet}:{fx:Chord;wet:number}){
 const set=new Set(fx.intervals.map(pc))
 return <div class="ge-fx-plot chord-plot">
  <svg viewBox="0 0 90 33" role="img" aria-label="和弦音级">
   {names.map((_,i)=><rect x={i*7.5+1} y={set.has(i)?4:20} width="5.5" height={set.has(i)?26:10}
    rx="1.5" fill={i===0?'var(--amber)':'currentColor'} opacity={set.has(i)?1:.22}/>)}
  </svg>
  <span>{fx.mode==='stack'?fx.intervals.length+' 音':'吸附'} · {pct(wet)}</span>
 </div>
}

export function ChordEditor({fx,set}:{fx:Chord;set:(v:Partial<Chord>)=>void}){
 const notes=fx.intervals,index=chordPreset(notes),full=notes.length>=MAX_CHORD_TONES
 const remove=(i:number)=>set({intervals:notes.filter((_,k)=>k!==i)})
 const add=(n:number)=>{if(!full&&!notes.includes(n))set({intervals:[...notes,n]})}
 const next=fx.mode==='stack'?[12,4,7,10,14,17,21,24].find(n=>!notes.includes(n)):
  [4,7,10,2,5,9,11,3,8,6,1].find(n=>!notes.some(x=>pc(x)===n))
 return <>
  <div class="chord-mode">{modes.map(([v,label])=>
   <button class={'mini'+(fx.mode===v?' on':'')} aria-pressed={fx.mode===v} onClick={()=>set({mode:v})}>{label}</button>)}</div>
  <Select title="和弦类型" options={index<0?[[-1,'自定义'],...options]:options} value={index}
   set={i=>{if(i>=0)set({intervals:[...chordPresets[i][1]]})}}/>
  <div class="chord-keys" role="group" aria-label="选择和弦音程">
   {names.map((name,i)=>{
    const at=notes.indexOf(i),other=at<0&&notes.some(n=>pc(n)===i)
    const selected=at>=0||fx.mode==='snap'&&other
    return <button class={[1,3,6,8,10].includes(i)?'dark':''} aria-pressed={selected}
     disabled={i===0||full&&!selected} title={name+' · '+signed(i)+' 半音'+(other?' · 其他八度已选':'')} aria-label={'切换 '+i+' 半音'}
     onClick={()=>{
      if(fx.mode==='snap'&&selected)set({intervals:notes.filter(n=>pc(n)!==i)})
      else if(at>=0)remove(at)
      else add(i)
     }}><span>{selected?'●':other?'○':''}</span></button>
   })}
  </div>
  <div class="chord-intervals">
   <div class="row between"><b>音程 · 半音</b>
    <button class="mini" disabled={full} onClick={()=>{if(next!==undefined)add(next)}}><Plus size={12}/>加音</button>
   </div>
   {notes.map((v,i)=><div class="row" key={i}>
    <span class="num">{i===0?'根':names[pc(v)]}</span>
    {i===0?<span class="num chord-root">0</span>:<>
     <NumberField label={'第 '+(i+1)+' 音音程'} min={-36} max={36} step={1} value={v} format={x=>signed(x,0)}
      set={value=>{
       if(value===v)return
       if(notes.includes(value)){S.message('这个音程已经在和弦中',true);return}
       const intervals=notes.slice();intervals[i]=value;set({intervals})
      }}/>
     <IconButton name={'移除第 '+(i+1)+' 音'} click={()=>remove(i)}><X size={13}/></IconButton>
    </>}
   </div>)}
  </div>
  <div class="chord-hint">{fx.mode==='stack'?'为每根分音叠加所选音程，原音始终保留。':'以当前琴键为根音，按八度重复。每根分音移向最近的和弦音，数量不变。'}</div>
 </>
}
