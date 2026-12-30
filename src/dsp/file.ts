import * as v from 'valibot'
import { zlibSync, unzlibSync } from 'fflate'
import { MAX_HARMONICS, MAX_FREE,ACTIVE_ID_LIMIT,MAX_ROUTES,MAX_GROUPS,validVoices,OPS,type Patch,type Clip } from './model'
import {names,compileGrid,MAX_NODES,MAX_CORDS} from './grid'
import {ordered} from './graph'
import {unisonModes,extendedUnison} from './unison'
import {waveSources,spectralModes,warps} from './wave-read'
import {waveFrames} from './wave-build'
import {majorPentatonic,MAX_CHORD_TONES,pitchClasses} from './chord'

const num=(min:number,max:number)=>v.pipe(v.number(),v.finite(),v.minValue(min),v.maxValue(max))
const int=(min:number,max:number)=>v.pipe(num(min,max),v.integer())
const bool=v.boolean(),name=v.pipe(v.string(),v.maxLength(120))
const id=v.pipe(v.string(),v.regex(/^[a-zA-Z0-9-]{1,32}$/))
const target=v.picklist(['gain','pitch','pan','morph','position','rate','index','module'])
const lfo=v.object({
 smoothing:v.optional(num(0,1)),
 active:bool,shape:v.picklist(['sine','triangle','rise','fall','square','curve','random']),rate:num(.005,40),depth:num(-4800,4800),
 positions:v.optional(v.pipe(v.array(num(0,1)),v.maxLength(256))),bends:v.optional(v.pipe(v.array(num(-1,1)),v.maxLength(255))),
 step:num(-360,360),phase:num(-360,360),target,retrigger:bool,once:bool,points:v.pipe(v.array(num(-1,1)),v.minLength(2),v.maxLength(256))
})
const env=v.object({a:num(0,10),d:num(0,12),s:num(0,1),r:num(0,12)})
const ids=v.pipe(v.array(int(1,ACTIVE_ID_LIMIT)),v.maxLength(ACTIVE_ID_LIMIT))
const wet=num(0,1),filterFields={cutoff:num(20,20000),q:num(.5,16)}
const processor=v.variant('kind',[
 v.object({kind:v.literal('chord'),mode:v.picklist(['stack','snap']),wet,
  tonic:v.optional(int(0,11)),
  scale:v.optional(v.pipe(v.array(int(0,11)),v.minLength(1),v.maxLength(12),
   v.check(xs=>xs[0]===0&&xs.every((x,i)=>i===0||x>xs[i-1])))),
  intervals:v.pipe(v.array(int(-36,36)),v.minLength(1),v.maxLength(MAX_CHORD_TONES))}),
 v.object({kind:v.literal('phaser'),scale:v.picklist(['harmonic','hz','octave']),
  harmonic:num(1,128),hz:num(10,20000),octave:num(.05,8),width:num(.01,1),offset:num(-1,1),speed:num(-20,20),wet,paused:bool,reverse:bool}),
 v.object({kind:v.literal('svf'),mode:v.picklist(['low','band','high','notch']),...filterFields,wet}),
 v.object({kind:v.literal('eq'),mode:v.picklist(['bell','lowShelf','highShelf']),...filterFields,boost:num(-18,18)}),
 v.object({kind:v.literal('chorus'),rate:num(0,10),depth:num(0,10),spread:num(0,1),wet}),
 v.object({kind:v.literal('delay'),time:num(1,1000),feedback:num(0,.84),damping:num(200,20000),pingPong:bool,wet})
])
const voice=v.object({cents:v.optional(num(-1200,1200)),hz:v.optional(num(-100,100)),pan:v.optional(num(-1,1)),
 phase:v.optional(num(-180,180)),gain:v.optional(num(-96,12))})
const unison=v.object({count:int(1,8),detune:num(0,100),width:num(0,1),phase:num(0,1),
 mode:v.optional(v.picklist(unisonModes)),hz:v.optional(num(0,100)),seed:v.optional(int(0,65535)),
 voices:v.optional(v.pipe(v.array(voice),v.maxLength(8)))})
const wave=v.object({source:v.picklist(waveSources),position:wet,warp:v.picklist(warps),amount:wet,
 spectral:v.picklist(spectralModes),depth:wet,asset:v.optional(v.object({name,pcm:v.pipe(v.string(),v.maxLength(2796204))}))})
const grid=v.object({
 nodes:v.pipe(v.array(v.object({id,fx:v.optional(processor),unison:v.optional(unison),wave:v.optional(wave),cycle:v.optional(bool),name:v.optional(name),kind:v.picklist([...Object.keys(names),...Object.keys(OPS)]),x:num(-100000,100000),y:num(-100000,100000),value:num(-20000,20000),pan:num(-1,1),trim:num(-96,24),on:bool,lfo:v.optional(lfo),env:v.optional(env)})),v.maxLength(MAX_NODES)),
 links:v.pipe(v.array(v.object({id,from:id,to:id,port:id,depth:num(-24000,24000)})),v.maxLength(MAX_CORDS))
})
const g=v.object({
 grid:v.optional(grid),
 id,name,color:int(0,7),active:bool,mute:bool,solo:bool,source:name,lo:int(1,512),hi:int(1,512),
 filter:v.picklist(['all','odd','even','custom']),ids,exclude:ids,rankIds:v.optional(ids),free:bool,gain:num(-96,24),pan:num(-1,1),tune:num(-48,48),cents:num(-200,200),
 env,lfo,follow:bool,morph:num(0,1),posOffset:num(-1,1),noise:num(0,2),receiveDb:num(-96,24),output:bool,
 ops:v.pipe(v.array(v.object({id,kind:v.picklist(Object.keys(OPS)),value:num(-20000,20000),on:bool})),v.maxLength(24))
})
const route=v.object({
 id,from:id,to:id,kind:v.picklist(['fm','pm','am','rm','audio','control']),on:bool,mode:v.picklist(['pair','offset','broadcast','near','mix','draw']),depth:num(-24000,24000),
 controlUnit:v.optional(id),offset:int(-512,512),wrap:bool,width:int(1,32),single:int(1,ACTIVE_ID_LIMIT),unit:bool,groupMix:bool,controls:v.picklist(['lfo','env','master','velocity','macro','key','random','follower']),
 target,step:num(-360,360),module:name,path:name,edits:v.record(v.pipe(v.string(),v.regex(/^\d{1,3}_\d{1,3}$/)),num(-1,1)),basis:v.picklist(['id','slot'])
})
const patch=v.object({
 layout:v.optional(v.pipe(v.array(v.object({key:name,x:num(-100000,100000),y:num(-100000,100000)})),v.maxLength(MAX_GROUPS+2))),
 schema:v.literal(4),name,limit:int(1,512),partials:v.pipe(v.array(v.object({id:int(1,ACTIVE_ID_LIMIT),anchor:v.optional(num(.00001,10000)),ratio:num(.00001,10000),amp:num(0,4),phase:num(-360,360)})),v.minLength(1),v.maxLength(ACTIVE_ID_LIMIT)),
 groups:v.pipe(v.array(g),v.minLength(1),v.maxLength(MAX_GROUPS)),routes:v.pipe(v.array(route),v.maxLength(MAX_ROUTES)),
 morph:num(0,1),ref:int(0,127),position:num(0,1),frozen:bool,speed:num(-4,4),loop:bool,noise:num(0,2),level:num(-96,12),aux:num(-96,12),macro:num(0,1),
 master:lfo,voices:v.pipe(v.number(),v.check(validVoices)),quality:v.picklist([1,2,4])
})
const clip=v.object({name,rate:int(8000,192000),factory:v.optional(v.picklist(['alloy','vowel','haze','dust','test']))})
const info=v.object({patch,clip})
function checkCurve(o:Patch['master']){
 if(o.smoothing!==undefined&&(!Number.isFinite(o.smoothing)||o.smoothing<0||o.smoothing>1))throw Error('随机 LFO 平滑度必须在 0% 到 100% 之间')
 const n=o.points.length,x=o.positions
 if(x&&(x.length!==n||x[0]!==0||x[n-1]!==1||x.some((v,i)=>i>0&&v<=x[i-1])))throw Error('LFO 曲线横坐标必须从 0 到 1 严格递增')
 if(o.bends&&o.bends.length!==n-1)throw Error('LFO 曲线段数错误')
}
export function validate(p:Patch){
 if(!validVoices(p.voices))throw Error('复音数须为正整数或不限')
 checkCurve(p.master)
 if(p.partials.length<p.limit||new Set(p.partials.map(x=>x.id)).size!==p.partials.length)throw Error('分音编号不正确')
 for(let i=0;i<p.partials.length;i++){
  const id=p.partials[i].id
  if(i<p.limit?id!==i+1:id<=MAX_HARMONICS||id>MAX_HARMONICS+MAX_FREE)throw Error('缺少分音')
 }
 const groups=new Set(p.groups.map(x=>x.id))
 if(groups.size!==p.groups.length||new Set(p.routes.map(x=>x.id)).size!==p.routes.length)throw Error('分组或路由编号重复')
 for(const group of p.groups){
  checkCurve(group.lfo)
  if(group.grid){
   for(const n of group.grid.nodes){
    if(n.lfo)checkCurve(n.lfo)
    if(n.fx&&!v.is(processor,n.fx))throw Error('处理器参数超出范围')
    if(n.unison&&(!v.is(unison,n.unison)||!['osc','tone'].includes(n.kind)))throw Error('齐奏参数无效')
    if(n.cycle!==undefined&&(n.kind!=='osc'||typeof n.cycle!=='boolean'))throw Error('周期查表需要加法振荡器')
    if(n.wave){
     if(n.kind!=='tone'||!v.is(wave,n.wave)||!!n.wave.asset!==(n.wave.source==='custom'))throw Error('波表参数无效')
     waveFrames(n.wave)
    }
   }
  }
  for(const op of group.ops){
   const d=OPS[op.kind]
   if(!d||op.value<d.min||op.value>d.max)throw Error('模块参数超出范围')
  }
 }
 for(const r of p.routes)if(!groups.has(r.from)||!groups.has(r.to))throw Error('连接的组不存在')
 const outputs=new Map<string,number>()
 for(const g of ordered(p)){
  const n=outputs.get(g.source)??1
  if(!g.grid){outputs.set(g.id,n);continue}
  const program=compileGrid(g,n)
  outputs.set(g.id,program.steps[program.bus].rows)
 }
 return p
}
const needsPTA7=(p:Patch)=>p.voices===0||p.voices>64||p.groups.some(g=>g.grid?.nodes.some(n=>n.fx))
const needsPTA8=(p:Patch)=>p.groups.some(g=>g.grid?.nodes.some(n=>n.unison&&extendedUnison(n.unison)))
export const needsPTA9=(p:Patch)=>p.groups.some(g=>g.grid&&(g.grid.nodes.some(n=>n.wave||n.cycle||n.fx?.kind==='chord')||
 g.grid.links.some(l=>['frame','spectrum','warp'].includes(l.port))))
/** .partia = PTA4..PTA9 + uncompressed byte count + zlib(JSON header + little-endian f32 input).
 * Store input, not a version-specific compiled DSP plan. */
export function pack(p:Patch,c:Clip):Uint8Array{
 const meta=new TextEncoder().encode(JSON.stringify({patch:p,clip:{name:c.name,rate:c.rate,factory:c.factory}}))
 if(4+meta.length+c.pcm.byteLength>64e6)throw Error('音色超过 64 MB，请缩减波表后再保存')
 const bytes=new Uint8Array(4+meta.length+c.pcm.byteLength)
 new DataView(bytes.buffer).setUint32(0,meta.length,true)
 bytes.set(meta,4);bytes.set(new Uint8Array(c.pcm.buffer,c.pcm.byteOffset,c.pcm.byteLength),4+meta.length)
 const data=zlibSync(bytes,{level:3})
 const next=p.voices>12||p.master.positions||p.master.bends||p.groups.some(g=>g.lfo.positions||g.lfo.bends||g.grid?.nodes.some(n=>n.unison||n.lfo?.positions||n.lfo?.bends))
 const out=new Uint8Array(8+data.length);out.set([80,84,65,needsPTA9(p)?57:needsPTA8(p)?56:needsPTA7(p)?55:next?54:p.groups.some(g=>g.grid)?53:52])
 new DataView(out.buffer).setUint32(4,bytes.length,true)
 out.set(data,8);return out
}
export function unpack(file:Uint8Array){
 if(file.length<16||file.length>65e6||!['PTA4','PTA5','PTA6','PTA7','PTA8','PTA9'].includes(String.fromCharCode(...file.subarray(0,4))))throw Error('请打开 PTA4 至 PTA9 格式的 .partia 音色文件')
 const len=new DataView(file.buffer,file.byteOffset).getUint32(4,true)
 if(len<64||len>(file[3]===57?64e6:16e6))throw Error('音色大小不正确')
 const buf=unzlibSync(file.subarray(8),{out:new Uint8Array(len)})
 const size=new DataView(buf.buffer,buf.byteOffset).getUint32(0,true)
 if(size+4>=buf.length||buf.length!==len)throw Error('音色数据不完整')
 const json=JSON.parse(new TextDecoder().decode(buf.subarray(4,size+4)))
 const o=v.parse(info,json),p=validate(o.patch as Patch)
 // Older snap patches used the played note. Preserve their sound at the
 // saved reference key once, then keep the resulting scale fixed.
 for(const g of p.groups)for(const {fx} of g.grid?.nodes??[]){
  if(fx?.kind==='chord'&&fx.tonic===undefined&&fx.scale===undefined){
   fx.tonic=fx.mode==='snap'?p.ref%12:0
   fx.scale=fx.mode==='snap'?pitchClasses(fx.intervals):[...majorPentatonic]
  }
 }
 if(file[3]<57&&needsPTA9(p))throw Error('该音色需要 PTA9 文件头')
 if(file[3]<56&&needsPTA8(p))throw Error('该音色需要 PTA8 文件头')
 if(file[3]<55&&needsPTA7(p))throw Error('该音色需要 PTA7 文件头')
 const pcm=new Float32Array(buf.slice(size+4).buffer)
 if(pcm.length>o.clip.rate*5.01||!pcm.length||!pcm.every(v=>Number.isFinite(v)&&Math.abs(v)<32))throw Error('采样数据无效')
 return {patch:p,clip:{...o.clip,pcm} as Clip}
}
