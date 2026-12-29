import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const edge=process.argv.includes('edge'),dir='qa/'+(edge?'edge':'chrome')
fs.mkdirSync(dir,{recursive:true})
const b=await chromium.launch({executablePath:process.env.CHROME_PATH||(edge?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe'),headless:true,args:['--mute-audio']})
const p=await b.newPage({viewport:{width:1440,height:900}})
p.setDefaultTimeout(6500)
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const q=s=>p.locator(s),btn=s=>p.getByRole('button',{name:s,exact:true})
const choose=(name,v)=>q('select[aria-label="'+name+'"]').selectOption(String(v))
const view=async label=>p.screenshot({path:dir+'/poly-'+label+'.png'})
await p.addInitScript(()=>{
 window.reading=null;window.series=[];window.errors=[]
 const device={id:'test1',name:'Virtual QA'}
 Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([[device.id,device]])})})
 window.chord=(n,on)=>{for(let i=0;i<n;i++)device.onmidimessage({data:[on?144:128,33+i,on?33:0]})}
 window.cc=(key,value)=>device.onmidimessage({data:[176,key,value]})
 const Worklet=window.AudioWorkletNode
 window.AudioWorkletNode=class extends Worklet{
  constructor(...args){
   super(...args)
   this.port.addEventListener('message',({data:d})=>{
    if(d.type==='meter'){
     window.reading=d
     series.push({n:d.meter.notes,peak:d.meter.peakL,load:d.load,cap:d.capacity,drops:d.underruns,lanes:d.lanes,osc:d.meter.oscillators})
    }else errors.push(d)
   })
   this.port.start()
  }
 }
})
const results=[]
async function stress(){
 const effects=process.argv.includes('--effects')
 const count=effects?80:48
 if(effects){
  await q('.preset-btn').click()
  await q('dialog .library-item').filter({hasText:'Echo Bloom'}).click()
  await p.waitForSelector('[data-ready=yes]')
 }
 await q('.budget').click()
 await choose('渲染线程',4)
 await choose('复音上限',effects?0:64)
 await btn('完成').click()
 await p.waitForTimeout(180)
 await p.evaluate(n=>{series.length=0;chord(n,true)},count)
 await p.waitForFunction(n=>reading?.meter.notes===n,count)
 await p.waitForTimeout(500)
 const start=Date.now()
 await p.evaluate(()=>{series.length=0})
 let moves=0
 const morph=q('.bp-node[data-node=in] input[type=range]')
 const box=await morph.boundingBox()
 while(Date.now()-start<60200){
  await p.mouse.move(box.x+box.width*.5,box.y+box.height*.5)
  await p.mouse.down()
  await p.mouse.move(box.x+box.width*(.5+.44*Math.sin(moves)),box.y+box.height*.5,{steps:5})
  await p.mouse.up()
  await p.waitForTimeout(440)
  moves++
 }
 const data=await p.evaluate(()=>({series,errors}))
 const rows=data.series,load=rows.map(r=>r.load).sort((a,b)=>a-b)
 const stats={ms:Date.now()-start,moves,reports:rows.length,voices:Math.min(...rows.map(r=>r.n)),peak:Math.max(...rows.map(r=>r.peak)),dropouts:rows.at(-1).drops,silent:rows.filter(r=>r.peak===0).length,median:load[load.length>>1],max:load.at(-1),errors:data.errors}
 const off=Date.now()
 await p.evaluate(n=>chord(n,false),count)
 await p.waitForFunction(()=>reading.meter.notes===0&&reading.meter.peakL===0&&reading.meter.peakR===0)
 stats.releaseMs=Date.now()-off
 stats.preset=effects?'Echo Bloom':'Glass Current'
 stats.dropsAfterRelease=await p.evaluate(()=>reading.underruns)
 console.log(JSON.stringify(stats))
 fs.writeFileSync(dir+(effects?'/fx-stress.json':'/poly-stress.json'),JSON.stringify(stats,null,2))
 assert(stats.reports>1100&&stats.voices===count&&stats.silent===0)
 if(effects)assert(stats.releaseMs>1000)
 assert.deepEqual(data.errors,[])
}
async function run(threads,count,kind,limit=count){
 await q('.budget').click()
 await choose('渲染线程',threads)
 await choose('复音上限',limit)
 if(limit===-1)await q('[aria-label=自定义复音数]').fill(String(count))
 await view('config'+threads)
 await btn('完成').click()
 await p.waitForTimeout(160)
 await p.evaluate(n=>{series.length=0;chord(n,true)},count)
 await p.waitForFunction(n=>reading?.meter.notes===n&&reading?.meter.peakL>.0001,count)
 await p.waitForTimeout(2350)
 const status=await p.evaluate(()=>({last:series.at(-1),errors,zero:series.slice(-24).filter(r=>!r.peak).length}))
 console.log(kind,threads,count,JSON.stringify(status))
 assert.equal(status.last.n,count)
 assert.equal(status.last.cap,limit===-1?count:limit)
 assert.equal(status.zero,0)
 assert.deepEqual(status.errors,[])
 if(threads>1){
  assert.equal(status.last.lanes.length,threads)
  assert.equal(status.last.lanes.reduce((a,b)=>a+b,0),count)
  assert(Math.max(...status.last.lanes)-Math.min(...status.last.lanes)<=1)
 }
 await view(threads+'-'+count)
 if(count>64){
  await p.evaluate(n=>{cc(64,127);chord(n,false)},count)
  await p.waitForTimeout(280)
  assert.equal(await p.evaluate(()=>reading.meter.held),count)
  await p.evaluate(()=>cc(64,0))
 }else await p.evaluate(n=>chord(n,false),count)
 await p.waitForFunction(()=>reading.meter.notes===0&&reading.meter.peakL===0)
 results.push({threads,count,kind,...status.last,zero:status.zero})
}
try{
 await p.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await p.waitForSelector('[data-ready=yes]')
 await btn('MIDI').click();await btn('连接 MIDI 设备').click();await btn('关闭').click()
 if(process.argv.includes('--stress'))await stress()
 else{
 await run(1,16,'Glass Current')
 await run(2,32,'Glass Current')
 await run(4,64,'Glass Current')
 await q('.preset-btn').click();await q('dialog .library-item').filter({hasText:'Morph Check'}).click()
 await p.waitForSelector('[data-ready=yes]')
 await run(1,73,'Morph Check · custom',-1)
 await run(2,80,'Morph Check · unlimited',0)
 await run(4,88,'Morph Check · unlimited',0)
 await p.evaluate(()=>chord(70,true))
 await p.waitForFunction(()=>reading?.meter.held===70)
 await q('.budget').click();await choose('复音上限',2);await btn('完成').click()
 await p.waitForFunction(()=>reading?.capacity===2&&reading.meter.held===70)
 await p.evaluate(()=>chord(1,true))
 await p.waitForFunction(()=>errors.some(e=>e.type==='busy'))
 assert.equal(await p.evaluate(()=>reading.meter.notes),70)
 await p.evaluate(()=>{errors=errors.filter(e=>e.type!=='busy');cc(120,0)})
 await p.waitForFunction(()=>reading.meter.notes===0&&reading.meter.peakL===0)
 await btn('组内节点').click()
 await q('[data-unit=osc] .bp-title b').click()
 await choose('齐奏层数',4)
 await run(4,32,'Morph Check · 4x Unison')
 await p.evaluate(()=>chord(10,true))
 await p.waitForFunction(()=>reading?.meter.notes===10)
 await p.keyboard.press('Escape')
 await p.waitForFunction(()=>reading?.meter.notes===0&&reading.meter.peakL===0)
 await run(1,8,'Morph Check · 4x Unison')
 fs.writeFileSync(dir+'/poly.json',JSON.stringify(results,null,2))
 }
 assert.deepEqual(errors,[])
} catch(e){
 await view('error')
 console.error(await p.evaluate(()=>({last:series.slice(-2),errors,toast:document.querySelector('.toast')?.textContent})))
 throw e
}finally{await b.close()}
