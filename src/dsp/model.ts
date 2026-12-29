/** Plain-data patch contract. No DOM, Web Audio or UI dependences in this directory. */
export const TAU = 2*Math.PI
export const clamp = (x:number, a=0,b=1) => Math.max(a, Math.min(b,x))
export const dbToGain = (db:number) => db<=-96 ? 0 : Math.pow(10,db*.05)
export const gainToDb = (amp:number) => Math.max(-96,20*Math.log10(Math.max(amp,1e-6)))
export const hz = (midi:number) => 440*2**((midi-69)/12)
export const MAX_HARMONICS=512, MAX_FREE=32, MAX_GROUPS=8, MAX_ROUTES=16
/** Zero is an explicit, serializable choice to play without a voice limit. */
export const validVoices=(n:number)=>Number.isSafeInteger(n)&&n>=0
export const ACTIVE_ID_LIMIT = MAX_HARMONICS+MAX_FREE
export const noteName = (m:number) => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][Math.round(m)%12]+(Math.floor(m/12)-1)
export const partialName = (id:number) => id<=MAX_HARMONICS ? 'H'+id : 'F'+(id-MAX_HARMONICS)
export const waveTypes=['sine','saw','square','triangle','pluck','hollow','clear'] as const
export type Wave = typeof waveTypes[number]
export interface Partial { anchor?:number;id:number; ratio:number; amp:number; phase:number }
export type Shape='sine'|'triangle'|'rise'|'fall'|'square'|'random'|'curve'
export type Target='gain'|'pitch'|'pan'|'morph'|'position'|'rate'|'index'|'module'
export interface Env { a:number; d:number; s:number; r:number }
export interface LFO {
 active:boolean; shape:Shape; rate:number; depth:number; step:number; phase:number; target:Target
 /** Fraction of each random cycle spent easing toward the next sample. */
 smoothing?:number
 retrigger:boolean; points:number[]; positions?:number[]; bends?:number[]; once:boolean
}
export const OPS = {
 ratio:{name:'频率倍率',min:.125,max:8,init:2,step:.125,unit:'×'},
 shift:{name:'频率偏移',min:-1600,max:1600,init:110,step:1,unit:'Hz'},
 low:{name:'低通筛选',min:20,max:20000,init:880,step:1,unit:'Hz'},
 high:{name:'高通筛选',min:20,max:20000,init:330,step:1,unit:'Hz'},
 prism:{name:'非谐波拉伸',min:-100,max:100,init:24,step:.1,unit:'%'},
 tilt:{name:'频谱倾斜',min:-12,max:12,init:-3,step:.1,unit:'dB/oct'},
 comb:{name:'梳状间距',min:10,max:2000,init:220,step:1,unit:'Hz'},
 limit:{name:'分音限幅',min:-60,max:0,init:-12,step:.1,unit:'dB'},
 pluck:{name:'高频衰减',min:0,max:100,init:38,step:.1,unit:'%'},
 spread:{name:'声像展开',min:-100,max:100,init:65,step:1,unit:'%'},
 gain:{name:'分音增益',min:-48,max:18,init:0,step:.1,unit:'dB'},
} as const
export type OpKind=keyof typeof OPS
export interface Op { id:string; kind:OpKind; value:number; on:boolean }
export type FilterType='all'|'odd'|'even'|'custom'
export interface Group {
 grid?:import("./grid").Grid
 id:string; name:string; color:number; active:boolean; mute:boolean; solo:boolean
 source:string; // '' = local A/B, otherwise partial send from upstream group
 lo:number; hi:number; filter:FilterType; ids:number[]; exclude:number[]; free:boolean; rankIds?:number[]
 gain:number; pan:number; tune:number; cents:number; env:Env; lfo:LFO
 follow:boolean; morph:number; posOffset:number; noise:number
 ops:Op[]; receiveDb:number; output:boolean
}
export type RouteKind='fm'|'pm'|'am'|'rm'|'audio'|'control'
export type MatrixMode='pair'|'offset'|'broadcast'|'near'|'mix'|'draw'
export type ControlSource='lfo'|'env'|'master'|'velocity'|'macro'|'key'|'random'|'follower'
export interface Route {
 id:string; from:string; to:string; kind:RouteKind; on:boolean; mode:MatrixMode; depth:number
 offset:number; wrap:boolean; width:number; single:number; unit:boolean; groupMix:boolean
 controlUnit?:string;controls:ControlSource; target:Target; step:number; module:string; path:string
 edits:Record<string,number>; basis:'id'|'slot'
}
export type ClipKey='alloy'|'vowel'|'haze'|'dust'|'test'
export interface Placement { key:string; x:number; y:number }
export interface Patch {
 layout?:Placement[]
 schema:4; name:string; limit:number; partials:Partial[]; groups:Group[]; routes:Route[]
 morph:number; ref:number; position:number; frozen:boolean; speed:number; loop:boolean
 noise:number; level:number; aux:number; macro:number; master:LFO; voices:number; quality:1|2|4
}
export interface Clip {
 name:string; rate:number; pcm:Float32Array; factory?:ClipKey
}
export type Bank = {
 token?:string; frames:number; stride:number; duration:number; origin:number; step:number
 freq:Float32Array; amp:Float32Array; noise:Float32Array; bands:number; tracks:number
}
/** Reusable A/B material. Each frame is indexed by stable source slot, not sorted pitch. */
export function ampFor(type:Wave,n:number){
 switch(type){
 case 'saw':return 1/n
 case 'square':return n%2?1/n:0
 case 'triangle':return n%2?1/(n*n):0
 case 'sine':return +(n===1)
 case 'pluck':return n===1?.95:Math.pow(.96,n)*(.26+.65*Math.sin(n*.46)**2)/Math.sqrt(n)
 case 'hollow':return n===1?.9:(n%2?.85:.08)*(.14+.86*Math.sin(n*.34)**2)/n**.56
 default:return 0
 }
}
export const referenceRatio=(a:Partial)=>a.id<=MAX_HARMONICS?a.id:a.anchor??a.ratio
export function detunePartial(a:Partial,cents:number){
 const base=referenceRatio(a)
 if(a.id>MAX_HARMONICS)a.anchor=base
 a.ratio=clamp(base*2**(clamp(cents,-100,100)/1200),.00001,10000)
}
export function randomize(partials:Partial[],mode:'amp'|'phase'|'ratio',ids:number[],rand=Math.random){
 for(const a of partials){
  if(ids.length&&!ids.includes(a.id))continue
  if(mode==='phase')a.phase=Math.round((rand()-.5)*3600)/10
  else if(mode==='ratio')detunePartial(a,(rand()-.5)*200)
  else a.amp=a.id===1&&!ids.length?.9:dbToGain(-rand()*34)/(a.id**.27)
 }
}
export function shapePartials(type:Wave,count:number):Partial[] {
 return Array.from({length:count},(_,k)=>({id:k+1,ratio:k+1,amp:ampFor(type,k+1),phase:type==='triangle'&&k%4===2?180:0}))
}
export const uid=()=>Math.random().toString(36).slice(2,10)
export function makeOp(kind:OpKind,value:number=OPS[kind].init):Op{return {kind,value,id:uid(),on:true}}
export function lfo():LFO {
 return {active:false,shape:'sine',rate:1,depth:6,step:0,phase:0,target:'gain',retrigger:true,once:false,points:[0,.7,1,.7,0,-.7,-1,-.7,0]}
}
export const colors=['#72e2c5','#fbb578','#b09bf8','#82bdff','#ef92a7','#e9d581','#84d8eb','#cdd787']
export function group(name:string,lo=1,hi=512,color=0):Group {
 return {id:uid(),name,color,active:true,mute:false,solo:false,source:'',lo,hi,filter:'all',ids:[],exclude:[],free:true,gain:-2,pan:0,tune:0,cents:0,
 env:{a:.012,d:.44,s:.81,r:.28},lfo:lfo(),follow:true,morph:0,posOffset:0,noise:lo===1?1:0,ops:[],receiveDb:0,output:true}
}
export function makePatch(name='初始音色',type:Wave='saw',limit=64):Patch{
 const m=lfo();m.active=true;m.target='morph';m.depth=0;m.rate=.35
 return {schema:4,name,limit,partials:shapePartials(type,limit),groups:[group('全频')],routes:[],morph:0,ref:57,position:.12,frozen:true,
 speed:1,loop:true,noise:.6,level:-10,aux:-9,macro:.5,master:m,voices:16,quality:1}
}
export function isAR(k:RouteKind){return k!=='audio'&&k!=='control'}
export function route(from:string,to:string,kind:RouteKind='pm'):Route{
 return {id:uid(),from,to,kind,on:true,mode:'pair',depth:kind==='fm'?110:kind==='audio'?-9:kind==='control'?6:kind==='pm'?1:.7,offset:1,wrap:false,width:4,single:1,unit:false,groupMix:false,controls:'lfo',target:'gain',step:0,module:'',path:'',edits:{},basis:'id'}
}
export function includes(g:Group,id:number){
 if(g.exclude.includes(id))return false
 if(g.filter==='custom')return g.ids.includes(id)
 if(id>MAX_HARMONICS)return g.free
 return id>=g.lo&&id<=g.hi&&(g.filter==='all'||(g.filter==='even'?id%2===0:id%2===1))
}
export const keyFor=(dst:number,src:number)=>dst+'_'+src
export const modes:Record<MatrixMode,string>={pair:'同号配对',offset:'编号偏移',broadcast:'单源广播',near:'邻近 K 根',mix:'共享混音',draw:'自由绘制'}
export const destNames:Record<Target,string>={gain:'分音增益',pitch:'音高',pan:'声像',morph:'Morph',position:'时间位置',rate:'LFO 速率',index:'调制深度',module:'模块参数'}
export const depthRange:Record<Target,[number,number,number,string,number]>={
 gain:[-36,36,.1,'dB',6],pitch:[-2400,2400,1,'ct',100],pan:[-1,1,.01,'',.5],morph:[-1,1,.01,'',.35],position:[-1,1,.01,'',.2],rate:[-20,20,.01,'Hz',1],index:[-1,1,.01,'',.5],module:[-1,1,.01,'',.15]
}
export function matrixKey(r:Route){return [r.from,r.to,r.mode,r.basis,r.offset,r.width,r.single,+r.wrap].join('/')}


export const bands = [90,180,360,720,1440,2880,5760,11520,18000]
