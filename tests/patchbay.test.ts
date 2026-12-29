import assert from 'node:assert/strict'
import fs from 'node:fs'
import {preset,library} from '../src/dsp/presets'
import {type Group,type Patch,makeOp,route} from '../src/dsp/model'
import {pack,unpack,validate} from '../src/dsp/file'
import {renderOffline} from '../src/dsp/offline'
import {analyze,pair} from '../src/dsp/analysis'
import {produce} from 'immer'
import {duplicate,blocks,cables,positions,wire,keyOf,cut,insert,trace,type Socket} from '../src/ui/patchbay'

const clip={name:'tone',rate:48000,pcm:new Float32Array(512)}
for(const i of library.keys()){
 const old=preset(i)
 const {patch:p}=unpack(pack(old,clip))
 assert.deepEqual(old,p)
 assert.equal(p.layout,undefined)
 const layout=positions(blocks(p))
 layout[1].x+=73
 p.layout=layout
 const next=unpack(pack(p,clip)).patch
 assert.deepEqual(positions(blocks(next)),layout)
 const render=(p:Patch)=>renderOffline(p,null,48000,p.ref,.08,false)
 assert.deepEqual(render(old),render(next))
 for(const cable of cables(next))assert(!/undefined|NaN/.test(trace(cable,cables(next),blocks(next)).d))
}
console.log(library.length,'preset PTA4–PTA7 round trips and identical stereo samples with layout')
if(process.argv[2]){
 const {patch:p,clip:c}=unpack(fs.readFileSync(process.argv[2]))
 assert(!p.layout)
 const render=(p:Patch)=>renderOffline(p,pair(analyze(c),p.partials,p.ref),48000,p.ref,.32,true)
 const a=render(p)
 p.layout=positions(blocks(p))
 const b=render(unpack(pack(p,c)).patch)
 assert(a.L.some(v=>Math.abs(v)>.0001))
 assert.deepEqual(a,b)
 console.log('legacy file with B reanalysis',p.name,a.L.length,'stereo frames identical')
}
const p=preset(8),a=p.groups[0],b=structuredClone(a)
b.id='another';p.groups.push(b)
function connect(x:Group,y:Group,type:Socket,op?:string){
 return wire(p,{side:'in',key:keyOf(y),type,op},{side:'out',key:keyOf(x),type})
}
const dry=()=>renderOffline(p,null,48000,p.ref,.2,false).L
const initial=dry()
cut(p,cables(p).find(c=>c.id==='bus:'+a.id)!)
assert.notDeepEqual(initial,dry())
wire(p,{side:'in',key:'out',type:'audio'},{side:'out',key:keyOf(a),type:'audio'})
assert.deepEqual(initial,dry())
connect(a,b,'partial')
assert.equal(b.source,a.id)
connect(b,a,'audio')
assert.throws(()=>validate(p),/反馈/)
p.routes=[]
cut(p,cables(p).find(c=>c.id==='src:'+b.id)!)
assert.equal(b.source,'')
assert.throws(()=>connect(a,a,'mod'))
const op=makeOp('gain',-5)
b.ops.push(op)
a.ops.push({...op})
const before=dry()
connect(a,b,'control',op.id)
assert.notDeepEqual(before,dry())
const r=p.routes[0]
assert.equal(r.target,'module')
assert.equal(r.module,op.id)
insert(p,{kind:op.kind,id:op.id,group:b.id},a.id,1)
assert.equal(b.ops.length,0)
assert.equal(r.to,a.id)
assert.equal(a.ops[1].id,r.module)
assert.notEqual(r.module,op.id)
validate(p)
console.log('output mute, cycle guard, direct parameter modulation and cross-group module ID remapping passed')
const old=preset(4)
const ctrl=route(old.groups[2].id,old.groups[0].id,'control')
ctrl.target='index';ctrl.path=old.routes[0].id
old.routes.push(ctrl)
const copy=produce(old,p=>{duplicate(p,[p.groups[2].id,p.groups[0].id])})
validate(copy)
assert.equal(copy.routes[2].from,copy.groups[4].id)
assert.equal(copy.routes[2].to,copy.groups[3].id)
assert.equal(copy.routes[3].path,copy.routes[2].id)
assert.equal(copy.routes[1].path,copy.routes[0].id)
console.log('subgraph duplication preserves internal modulation references')
