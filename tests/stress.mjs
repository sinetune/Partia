import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
fs.mkdirSync("qa",{recursive:true})
const grid=process.argv.includes('--grid')
const b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio','--disable-renderer-backgrounding']})
const p=await b.newPage({viewport:{width:1366,height:768}})
const err=[]
p.on('pageerror',e=>{err.push(e.message);console.error(e.message)})
p.setDefaultTimeout(4200)
await p.addInitScript(()=>{
 const orig=window.AudioWorkletNode
 window.records=[]
 window.AudioWorkletNode=class extends orig{
  constructor(...args){
   super(...args)
   window.audioCtx=args[0]
   this.port.addEventListener('message',({data:d})=>{
    if(d.type==='meter'){
     if(!d.visual&&d.meter.notes>0)window.fault='missing visual'
     window.records.push([performance.now(),d.meter.peakL,d.meter.peakR,d.meter.notes,d.load,d.capacity,d.meter.position,d.meter.oscillators])
    }
    if(d.type==='error')window.fault=d.message
   })
   this.port.start()
  }
 }
 const ca=AudioContext.prototype.createAnalyser
 AudioContext.prototype.createAnalyser=function(){const analyser=ca.call(this);window.trace=analyser;return analyser}
})
try{
 await p.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await p.getByRole('button',{name:grid?'组内节点':'音色设计',exact:true}).click()
 await p.waitForSelector('[data-ready=yes]')
 await p.locator('.preset-btn').click()
 await p.locator('dialog .library-item').filter({hasText:grid?'Twin Orbit':'Vowel Drift'}).click()
 await p.waitForSelector('[data-ready=yes]')
 await p.keyboard.press('Space')
 await p.waitForFunction(()=>window.records.at(-1)?.[3]===1)
 const dial=p.locator('.morph .dial'),q=p.locator('[data-qa=scrub]')
 const point=async elem=>{const r=await elem.boundingBox();return {x:r.x+r.width*.5,y:r.y+r.height*.5,w:r.width}}
 const knob=grid?null:await point(dial),scrub=grid?null:await point(q)
 const pin=id=>p.locator('[data-jack="'+id+'"]')
 let rewires=0
 if(grid)await p.locator('.ge-probe').waitFor()
 const start=await p.evaluate(()=>[performance.now(),window.audioCtx.currentTime])
 let k=0
 while((await p.evaluate(()=>performance.now()))-start[0]<60500){
  if(grid){
   const ctrl=p.locator('[data-unit="upper"] .ge-inline input')
   const dial=await point(ctrl)
   if(k%2===0)await p.mouse.click(dial.x+Math.sin(.32*k)*dial.w*.14,dial.y)
   if(k%2===0){
    // Keep the two existing oscillator outputs live while a PM connection is patched in/out.
    await pin('osc:send').click()
    await pin('upper:pm').click()
    await p.locator('[data-cord][data-port="pm"]').waitFor({state:'attached'})
   }else{
    await p.keyboard.press('Delete')
    await p.locator('[data-cord][data-port="pm"]').waitFor({state:'detached'})
   }
   rewires++
   await p.keyboard.down(k%2?'g':'k')
   if(k===0)await p.screenshot({path:'qa/monitor-grid.png'})
   await p.waitForTimeout(420)
   await p.keyboard.up(k%2?'g':'k')
   await p.waitForTimeout(320)
   k++
   continue
  }
  const offset=k%2?-96:96
  await p.mouse.move(knob.x,knob.y)
  await p.mouse.down();await p.mouse.move(knob.x,knob.y+offset,{steps:15});await p.mouse.up()
  await p.mouse.click(scrub.x+scrub.w*.4*Math.sin(k*1.8),scrub.y)
  await p.keyboard.down(k%2?'g':'k')
  if(k%3===0)await p.locator('.freeze').click()
  if(k%5===0){
   await p.getByRole('button',{name:'发声',exact:true}).click()
   if(k===0)await p.screenshot({path:'qa/monitor.png'})
  }else if(k%5===1)await p.getByRole('button',{name:'振幅',exact:true}).click()
  await p.waitForTimeout(470)
  await p.keyboard.up(k%2?'g':'k')
  await p.waitForTimeout(330)
  k++
 }
 const result=await p.evaluate(()=>({data:window.records,time:performance.now(),clock:window.audioCtx.currentTime,fault:window.fault}))
 const rows=result.data.filter(r=>r[0]>=start[0])
 const absMax=Math.max(...rows.map(r=>Math.max(r[1],r[2])))
 const loads=rows.map(r=>r[4]).sort((a,b)=>a-b)
 const out={iterations:k,rewires,browser:b.version(),wallSeconds:(result.time-start[0])/1000,clockSeconds:result.clock-start[1],reports:rows.length,
  absMax,silent:rows.filter(r=>r[1]===0&&r[2]===0).length,limitChanges:rows.filter(r=>r[5]!==16).length,peakVoices:Math.max(...rows.map(r=>r[3])),
  measuredMedian:loads[Math.round(loads.length/2)],measuredMax:loads.at(-1),error:err,fault:result.fault}
 console.log(JSON.stringify(out))
 fs.writeFileSync(grid?'qa/stress-grid.json':'qa/stress.json',JSON.stringify(out,null,2))
 assert(!result.fault&&err.length===0)
 assert(rows.length>1100&&rows.every(r=>r[3]>0))
 assert(absMax>0&&absMax<=1)
 assert.equal(out.limitChanges,0)
 if(grid)assert(rewires>=25&&out.silent===0)
 await p.keyboard.press('Escape');await p.waitForTimeout(380)
 assert.equal(await p.evaluate(()=>window.records.at(-1)[3]),0)
}finally{await b.close()}
