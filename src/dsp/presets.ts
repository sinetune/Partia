import {example} from './grid-presets'
import {makePatch,group,makeOp,route,type Patch,type ClipKey} from './model'
export const library:{name:string;clip:ClipKey;desc:string}[]=[
 {name:'Glass Current',clip:'alloy',desc:'合金 · 逐根推进'},
 {name:'Vowel Drift',clip:'vowel',desc:'元音 · 低音保留'},
 {name:'Silver Mist',clip:'haze',desc:'和弦 · 慢速形变'},
 {name:'Dust Collider',clip:'dust',desc:'颗粒 · 金属冲击'},
 {name:'Phase Engine',clip:'alloy',desc:'相位调制 · 双组配对'},
 {name:'Split Octave',clip:'vowel',desc:'分音发送 · 倍频筛选'},
 {name:'Ring Signal',clip:'alloy',desc:'环形调制 · 单源广播'},
 {name:'Morph Check',clip:'test',desc:'校准 · 440 至 550 Hz'},
 {name:'Init Saw',clip:'alloy',desc:'初始音色 · 单组锯齿'},
 {name:'Twin Orbit',clip:'alloy',desc:'节点 · 双加法振荡器与独立包络'},
 {name:'Pulse Relay',clip:'test',desc:'节点 · 门控包络与相位调制'},
 {name:'Soft Sweep',clip:'vowel',desc:'节点 · 滤波与 VCA'},
 {name:'Moving Notches',clip:'alloy',desc:'分音扫描 · 每 6 根一个凹口'},
 {name:'Wide Saw',clip:'alloy',desc:'齐奏 · 五层立体声锯齿'},
 {name:'Spectral Tide',clip:'alloy',desc:'分音 Phaser · 三路扫描调制'},
 {name:'Velvet Cut',clip:'vowel',desc:'共振低通 · 双包络与高架均衡'},
 {name:'Echo Bloom',clip:'alloy',desc:'拨弦 · 立体声合唱与乒乓延迟'},
]
export function preset(i:number):Patch {
 const p=makePatch(library[i].name,i===0||i===16?'pluck':i===1?'hollow':i===2?'triangle':i===7?'sine':'saw',i===7?16:i===8?128:64)
 if(i>=9)return example(p,i)
 const body=group('主体',4,15,0),low=group('低频',1,3,2),top=group('亮层',16,512,1)
 body.free=true;low.free=false;top.free=false
 const main=p.groups[0]
 if(i===0){
  p.morph=.38;p.position=.115;p.groups=[body,low,top];p.level=-8
  body.env={a:.014,d:.62,s:.74,r:.48}
  body.lfo={...body.lfo,active:true,depth:6,step:60,rate:.64}
  body.noise=.8;low.noise=0;top.gain=-3
  top.ops.push(makeOp('spread',59),makeOp('pluck',2.5))
  low.env.r=.31;top.env.r=.58
 } else if(i===1){
  p.ref=45;p.morph=.81;p.groups=[low,body,top];p.frozen=false;p.speed=.7;p.position=0
  low.follow=false;low.morph=0;low.noise=0
  body.noise=.8;body.gain=1;top.gain=.5
  body.ops.push(makeOp('comb',425))
  body.lfo={...body.lfo,active:true,target:'morph',depth:.18,rate:.41}
 } else if(i===2){
  p.ref=48;p.morph=.75;p.position=.24;p.frozen=false;p.speed=.38
  main.env={a:.18,d:1,s:.85,r:1.8}
  main.ops.push(makeOp('spread',75))
  main.lfo={...main.lfo,active:true,target:'gain',step:36,rate:.19,depth:5}
  p.master.depth=.23;p.master.rate=.14
 } else if(i===3){
  p.ref=60;p.morph=.77;p.position=.02;p.frozen=false;p.loop=false
  p.noise=.94;main.env={a:.005,d:.9,s:.18,r:.22}
  main.ops=[makeOp('prism',7),makeOp('spread',85)]
 } else if(i===4||i===6){
  p.ref=33;p.morph=0
  const mod=group('调制源',4,16,3)
  mod.free=false;mod.tune=i===6?-12:6;mod.output=false
  low.follow=false;low.morph=0
  const link=route(mod.id,body.id,i===6?'rm':'pm')
  link.unit=true;link.depth=i===6?.94:1.4;link.mode=i===6?'broadcast':'pair';link.single=5
  body.lfo={...body.lfo,target:'index',depth:.82,rate:.72,active:true}
  body.gain=1
  p.groups=[body,low,mod];p.routes=[link]
 } else if(i===5){
  p.ref=33
  const tap=group('源谱',1,512,3)
  tap.output=false;tap.noise=0
  body.ops=[makeOp('low',880),makeOp('ratio',2)]
  top.lo=12;top.hi=32;top.cents=7
  for(const [g,depth,step] of [[low,6,0],[body,12,60],[top,6.5,180]] as const){
   g.source=tap.id;g.lfo={...g.lfo,active:true,depth,step,rate:1}
  }
  p.groups=[body,low,top,tap]
 } else if(i===7){
  p.ref=69;main.env={a:.012,d:.05,s:1,r:.09};p.position=.5;p.morph=.5;p.noise=0
 }
 return p
}
