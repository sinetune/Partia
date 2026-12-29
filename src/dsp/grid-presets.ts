import {type Patch,makeOp} from './model'
import {type Kind,type Port,unit,connectGrid,isOp,type Grid} from './grid'

/** These examples use the very same nodes, IDs and input ports as a hand-wired patch. */
export function example(p:Patch,i:number){
 const g=p.groups[0],grid:Grid={nodes:[],links:[]}
 g.grid=grid;g.noise=0;g.gain=-4
 const add=(k:Kind,x:number,y:number,id:string=k)=>{
  const n=unit(k,x,y,id);grid.nodes.push(n)
  if(isOp(k))g.ops.push({...makeOp(k),id})
  return n
 }
 const cable=(from:string,to:string,port:Port,depth?:number)=>{
  const c=connectGrid(grid,from,to,port)
  if(depth!==undefined)c.depth=depth
 }
 if(i===14){
  g.name='潮汐扫描';p.ref=45
  g.env={a:.025,d:.9,s:.74,r:.42};g.lfo.rate=.16
  add('source',0,0);add('env',0,270);add('lfo',0,450)
  add('phaser',305,0);add('osc',620,0);add('out',925,70)
  cable('source','phaser','partial');cable('phaser','osc','partial')
  cable('env','osc','amp');cable('osc','out','audio');cable('phaser','out','partial')
  cable('lfo','phaser','width',.24);cable('env','phaser','offset',.22);cable('lfo','phaser','speed',.45)
 }else if(i===15||i===16){
  const cut=i===15
  g.name=cut?'共振扫频':'回声花园';p.ref=cut?45:57
  g.env=cut?{a:.012,d:.82,s:.56,r:.26}:{a:.004,d:.29,s:.16,r:.11}
  add('source',0,0);add('env',0,280);add('osc',285,0)
  const a=add(cut?'svf':'chorus',570,0)
  const b=add(cut?'eq':'delay',855,0)
  add('out',1140,0)
  cable('source','osc','partial');cable('env','osc','amp')
  cable('osc',a.id,'audio');cable(a.id,b.id,'audio');cable(b.id,'out','audio')
  cable('source','out','partial')
  if(cut){
   const env=add('env',285,370,'sweep')
   env.name='滤波包络';env.env={a:.115,d:1.17,s:.26,r:.44}
   a.fx={kind:'svf',mode:'low',cutoff:340,q:2.7,wet:1}
   b.fx={kind:'eq',mode:'highShelf',cutoff:2100,q:.71,boost:4}
   cable(env.id,a.id,'cutoff',4.2)
  }else{
   g.gain=3
   a.fx={kind:'chorus',rate:.53,depth:4.2,spread:.5,wet:.42}
   b.fx={kind:'delay',time:275,feedback:.44,damping:4800,wet:.4,pingPong:true}
  }
 }else if(i===12||i===13){
  const sweep=i===12
  g.name=sweep?'分音扫描':'五层齐奏';p.ref=45;p.morph=0
  g.env={a:.012,d:.36,s:.86,r:.43}
  add('source',0,0);add('env',0,280)
  const osc=add('osc',330,0)
  add('out',652,82)
  cable('source','osc','partial');cable('env','osc','amp')
  cable('osc','out','audio');cable('source','out','partial')
  if(sweep){
   add('lfo',0,465)
   g.lfo={...g.lfo,shape:'curve',step:60,rate:.33,active:true,points:[0,0,-1,0,0],positions:[0,.32,.5,.68,1],bends:[0,-.18,.18,0]}
   cable('lfo','osc','gain',36)
  }else{
   osc.unison={count:5,detune:13,width:.86,phase:.71}
   g.env.a=.04;g.env.r=.74
  }
 }else if(i===9){
  g.name='双层分音';p.morph=.27;p.position=.12;p.ref=45
  g.env={a:.008,d:.46,s:.63,r:.33}
  g.lfo.rate=.42;g.lfo.step=20
  add('source',0,0)
  add('env',0,270)
  add('lfo',0,458)
  const a=add('osc',320,0);a.pan=-.43;a.value=-.06
  const b=add('osc',620,290,'upper');b.pan=.5;b.value=12.06;b.trim=-6
  const e=add('env',320,462,'slow')
  e.env={a:.29,d:.42,s:.55,r:1.1}
  add('out',940,168)
  cable('source','osc','partial');cable('source','upper','partial')
  cable('env','osc','amp');cable('slow','upper','amp')
  cable('lfo','upper','pitch',13)
  cable('osc','out','audio');cable('upper','out','audio')
  cable('source','out','partial')
 }else if(i===10){
  g.name='门控脉冲';p.ref=45;g.lfo.shape='square';g.lfo.rate=3.5
  g.env={a:.004,d:.09,s:.43,r:.055}
  add('lfo',0,0);add('env',294,0)
  const motion=add('lfo',0,215,'motion')
  motion.lfo!.rate=.27;motion.lfo!.shape='triangle'
  const m=add('tone',294,205,'mod');m.value=12
  add('tone',590,0);add('out',890,44)
  cable('lfo','env','trigger');cable('env','tone','amp')
  cable('motion','mod','pitch',20);cable('mod','tone','pm',3.2)
  cable('tone','out','audio')
 }else{
  g.name='滤波扫频';p.ref=45;p.morph=.2
  g.lfo.rate=.36;g.env={a:.02,d:.38,s:.66,r:.58}
  add('source',0,0);add('osc',295,0)
  add('lfo',0,288);add('env',295,400)
  add('filter',600,0).value=1300
  add('vca',600,260);add('out',900,183)
  cable('source','osc','partial');cable('source','out','partial')
  cable('osc','filter','audio');cable('lfo','filter','amount',.36)
  cable('filter','vca','audio');cable('env','vca','amp');cable('vca','out','audio')
 }
 return p
}
