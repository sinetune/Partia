import {Plus,X} from 'lucide-preact'
import {chordPreset,chordPresets,majorPentatonic,minorPentatonic,MAX_CHORD_TONES,pitchClasses,type Chord} from '../dsp/chord'
import {IconButton,NumberField,Select,pct,signed,type Opt} from './controls'
import {S} from './studio'

const names=['1','♭2','2','♭3','3','4','♯4','5','♭6','6','♭7','7']
const pc=(n:number)=>((n%12)+12)%12
const modes:Opt<Chord['mode']>[]=[['stack','叠加音程'],['snap','调性吸附']]
const options=chordPresets.map(([label],i)=>[i,label] as Opt<number>)
const keys=['C','D♭','D','E♭','E','F','F♯','G','A♭','A','B♭','B']
const major=[0,2,4,5,7,9,11]
const scales:{label:string;notes:number[];mode?:number}[]=[
 {label:'五声大调',notes:majorPentatonic,mode:0},
 {label:'五声小调',notes:minorPentatonic,mode:5},
 ...['Ionian','Dorian','Phrygian','Lydian','Mixolydian','Aeolian','Locrian'].map((label,i)=>
  ({label,notes:pitchClasses(major.map(n=>n-major[i])),mode:i})),
 ...chordPresets.map(([label,notes])=>({label:label.split(' · ')[1],notes:pitchClasses(notes)}))
]
const scaleOptions=scales.map(({label},i)=>[i,label] as Opt<number>)

// Find the degree in the relative major so pentatonic scales skip the right letters.
function spell(tonic:number,index:number,offset:number){
 const mode=scales[index]?.mode
 if(mode===undefined)return keys[pc(tonic+offset)]
 const relative=keys[pc(tonic-major[mode])],degree=major.indexOf(pc(major[mode]+offset))
 const letter=('CDEFGAB'.indexOf(relative[0])+degree)%7,alter=pc(tonic+offset-major[letter])
 return 'CDEFGAB'[letter]+(alter===11?'♭':alter===1?'♯':'')
}
function scaleInfo(fx:Chord){
 const tonic=fx.tonic??0,notes=fx.scale??majorPentatonic
 const index=scales.findIndex(({notes:xs})=>xs.length===notes.length&&xs.every((n,i)=>n===notes[i]))
 const labels=notes.map(n=>spell(tonic,index,n))
 return {tonic,notes,index,labels,name:labels[0]+' '+(scales[index]?.label??'自定义')}
}

export function ChordPlot({fx,wet}:{fx:Chord;wet:number}){
 const scale=fx.mode==='snap'?scaleInfo(fx):undefined,tonic=scale?.tonic??0
 const set=new Set((scale?.notes??fx.intervals).map(n=>pc(tonic+n)))
 return <div class="ge-fx-plot chord-plot">
  <svg viewBox="0 0 90 33" role="img" aria-label={scale?.name??'和弦音级'}>
   {names.map((_,i)=><rect x={i*7.5+1} y={set.has(i)?4:20} width="5.5" height={set.has(i)?26:10}
    rx="1.5" fill={i===tonic?'var(--amber)':'currentColor'} opacity={set.has(i)?1:.22}/>)}
  </svg>
  <span>{scale?.name??(fx.intervals.length+' 音 · '+pct(wet))}</span>
 </div>
}

type EditorProps={fx:Chord;set:(v:Partial<Chord>)=>void}
export function ChordEditor({fx,set}:EditorProps){
 return <>
  <div class="chord-mode">{modes.map(([v,label])=>
   <button class={'mini'+(fx.mode===v?' on':'')} aria-pressed={fx.mode===v} onClick={()=>set({mode:v})}>{label}</button>)}</div>
  {fx.mode==='snap'?<ScaleEditor fx={fx} set={set}/>:<StackEditor fx={fx} set={set}/>}
 </>
}

function ScaleEditor({fx,set}:EditorProps){
 const {tonic,notes,index,labels}=scaleInfo(fx)
 const tonics=keys.map((_,i)=>[i,spell(i,index,0)] as Opt<number>)
 return <>
  <div class="chord-scale">
   <Select title="固定主音" options={tonics} value={tonic} set={tonic=>set({tonic})}/>
   <Select title="调式" options={index<0?[[-1,'自定义'],...scaleOptions]:scaleOptions} value={index}
    set={i=>{if(i>=0)set({scale:[...scales[i].notes]})}}/>
  </div>
  <div class="chord-keys" role="group" aria-label="选择吸附音级">
   {keys.map((key,i)=>{
    const degree=pc(i-tonic),at=notes.indexOf(degree),name=labels[at]??key
    return <button class={[1,3,6,8,10].includes(i)?'dark':''} aria-pressed={at>=0}
     disabled={i===tonic} title={name+(i===tonic?' · 主音':'')} aria-label={'切换音级 '+name}
     onClick={()=>set({scale:at>=0?notes.filter(n=>n!==degree):pitchClasses([...notes,degree])})}>
     <span>{at>=0?'●':''}</span></button>
   })}
  </div>
  <b class="chord-notes">{labels.join('  ')}</b>
  <div class="chord-hint">换键时调性保持固定。每根分音移向最近的音阶音，点选上方琴键可自定义音阶。</div>
 </>
}

function StackEditor({fx,set}:EditorProps){
 const notes=fx.intervals,index=chordPreset(notes),full=notes.length>=MAX_CHORD_TONES
 const remove=(i:number)=>set({intervals:notes.filter((_,k)=>k!==i)})
 const add=(n:number)=>{if(!full&&!notes.includes(n))set({intervals:[...notes,n]})}
 const next=[12,4,7,10,14,17,21,24].find(n=>!notes.includes(n))
 return <>
  <Select title="和弦类型" options={index<0?[[-1,'自定义'],...options]:options} value={index}
   set={i=>{if(i>=0)set({intervals:[...chordPresets[i][1]]})}}/>
  <div class="chord-keys" role="group" aria-label="选择和弦音程">
   {names.map((name,i)=>{
    const at=notes.indexOf(i),other=at<0&&notes.some(n=>pc(n)===i)
    return <button class={[1,3,6,8,10].includes(i)?'dark':''} aria-pressed={at>=0}
     disabled={i===0||full&&at<0} title={name+' · '+signed(i)+' 半音'+(other?' · 其他八度已选':'')} aria-label={'切换 '+i+' 半音'}
     onClick={()=>at>=0?remove(at):add(i)}><span>{at>=0?'●':other?'○':''}</span></button>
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
  <div class="chord-hint">为每根分音叠加所选音程，原音始终保留。</div>
 </>
}
