import {writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {zlibSync} from 'fflate'
import {preset} from '../../src/dsp/presets'
import {shapePartials,group,route,makeOp,type Patch} from '../../src/dsp/model'
import {addUnit,connectGrid,ensureGrid} from '../../src/dsp/grid'
import {makeClip} from '../../src/dsp/material'
import {pair,analyze} from '../../src/dsp/analysis'
import {pack} from '../../src/dsp/file'
import {snapshot} from '../../src/dsp/plugin-wire'
import {renderOffline} from '../../src/dsp/offline'

const dir=resolve('work/native/generated')
mkdirSync(dir,{recursive:true})
const clip=makeClip('alloy')
delete clip.factory
clip.name='Local fixture.wav'
const audio=analyze(clip)
function fixture(p:Patch,name:string,oracle=true){
 const bank=pair(audio,p.partials,p.ref)
 bank.token='user-'+name
 const json=Buffer.from(JSON.stringify(snapshot(p,-1,clip,bank)))
 const head=Buffer.alloc(8)
 head.write('PAN1');head.writeUInt32LE(json.length,4)
 writeFileSync(dir+'/'+name+'.bin',Buffer.concat([head,zlibSync(json)]))
 writeFileSync(dir+'/'+name+'.partia',pack(p,clip))
 if(!oracle)return
 const {L,R}=renderOffline(p,bank,48000,p.ref,.47,true)
 writeFileSync(dir+'/'+name+'.pcm',Buffer.concat([Buffer.from(L.buffer,0,L.byteLength),Buffer.from(R.buffer,0,R.byteLength)]))
}
const p=preset(14),layer=p.groups[0],grid=ensureGrid(layer)
p.name='Partia Route QA';p.voices=0;p.quality=2;p.morph=.33;p.speed=-.3;p.frozen=false
p.partials[6].ratio=6.84;p.partials[2].phase=71
p.partials.push({id:513,ratio:1.731,amp:.127,phase:-18,anchor:1.73})
layer.lfo={...layer.lfo,shape:'curve',step:19,points:[0,.6,-.91,.4,0],positions:[0,.15,.69,.89,1],bends:[.4,-.5,.89,.3]}
grid.nodes.find(n=>n.kind==='osc')!.unison={count:3,width:.71,phase:.23,detune:8}
const fx=grid.nodes.find(n=>n.kind==='phaser')!.fx!
if(fx.kind==='phaser'){fx.scale='octave';fx.octave=1.31}
const tone=addUnit(layer,'tone',320,460)
tone.value=3
connectGrid(grid,tone.id,'osc','fm').depth=32
connectGrid(grid,tone.id,'osc','pm').depth=.13
connectGrid(grid,tone.id,'osc','am').depth=.1
connectGrid(grid,tone.id,'osc','rm').depth=.18
const mod=group('Modulator',1,10,1)
mod.output=false;mod.lfo.active=true;mod.cents=8
mod.ops.push(makeOp('spread'),makeOp('prism',5),makeOp('gain',-4))
const branch=group('Inherited',2,17,2)
branch.source=layer.id;branch.ops.push(makeOp('comb',240),makeOp('ratio',2),makeOp('shift',137),makeOp('tilt',-2))
p.groups.push(mod,branch)
for(const [kind,mode,d] of [['fm','pair',7],['pm','mix',.16],['am','offset',.3],['rm','draw',.12],['pm','near',.12],['am','broadcast',.15]] as const){
 const r=route(mod.id,layer.id,kind)
 r.mode=mode;r.depth=d;r.unit=kind!=='rm';r.edits={'1_2':-.4,'7_1':.21,'513_513':-.43}
 p.routes.push(r)
}
const cv=route(mod.id,branch.id,'control')
cv.target='module';cv.module=branch.ops[0].id;cv.depth=.03;cv.step=22
p.routes.push(cv,route(layer.id,branch.id,'audio'))
fixture(p,'matrix')
const q=preset(8)
q.limit=512;q.partials=shapePartials('saw',q.limit);q.ref=33;q.quality=4;q.voices=1000
for(let i=0;i<32;i++)q.partials.push({id:513+i,ratio:(i+1)*1.344,phase:i,amp:.02})
q.groups[0].ops.push(makeOp('high',150),makeOp('low',6500),makeOp('limit',-20),makeOp('pluck',1.2))
fixture(q,'full')
const r=preset(7)
r.voices=0;r.level=-32;r.morph=0
fixture(r,'unlimited',false)
