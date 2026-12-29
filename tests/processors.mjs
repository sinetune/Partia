import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import fs from 'node:fs'
import wave from 'wavefile'

const edge=process.argv.includes('edge'),dir='qa/'+(edge?'edge':'chrome')
fs.mkdirSync(dir,{recursive:true})
const executablePath=process.env.CHROME_PATH||(edge?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe')
const browser=await chromium.launch({executablePath,args:['--mute-audio']})
const p=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true})
const errors=[]
p.setDefaultTimeout(7500)
p.on('pageerror',e=>errors.push(e.message))
p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
const q=s=>p.locator(s),btn=name=>p.getByRole('button',{name,exact:true})
const select=(name,x)=>q('select[aria-label="'+name+'"]').selectOption(String(x))
const node=k=>q('.ge-node[data-type="'+k+'"]')
const focus=async(k,i=0)=>node(k).nth(i).locator('.bp-title b').click()
const shot=async s=>{await p.waitForTimeout(170);await p.screenshot({path:dir+'/fx-'+s+'.png',fullPage:true})}
const key=k=>p.keyboard.press(k)
const ready=()=>p.waitForSelector('[data-ready=yes]')
const play=async()=>{await p.mouse.click(4,4);await key('Space');await p.waitForFunction(()=>window.report?.meter.held&&report.meter.peakL>.001)}
const panic=async()=>{await p.mouse.click(4,4);await key('Escape');await p.waitForFunction(()=>report.meter.notes===0&&report.meter.peakL===0)}
const pick=async name=>{
 await q('.preset-btn').click();await q('dialog .library-item').filter({hasText:name}).click()
 await ready()
}
const patch=async()=>{await p.waitForTimeout(100);return p.evaluate(()=>window.patch)}
const graph=async()=>(await patch()).groups[0].grid
const change=async(name,value)=>{
 const box=q('.ge-details')
 await box.getByRole('button',{name,exact:true}).click()
 const field=box.locator('input[aria-label="'+name+' 数值"]')
 await field.fill(String(value));await field.press('Enter')
}
const download=async(label,name)=>{
 const ticket=p.waitForEvent('download',{timeout:30000})
 await btn(label).click()
 const path=dir+'/'+name
 await (await ticket).saveAs(path)
 return path
}
async function insert(kind,from,to,port){
 const path=q('[data-cord][data-from="'+from+'"][data-to="'+to+'"][data-port="'+port+'"] .hit')
 const [x,y]=await path.evaluate(h=>{
  const v=h.getPointAtLength(h.getTotalLength()*.5).matrixTransform(h.getScreenCTM())
  return [v.x,v.y]
 })
 await q('.ge-search input').fill(kind)
 const source=q('.ge-library [data-kind="'+kind+'"]')
 const b=await source.boundingBox()
 await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down()
 await p.mouse.move(x,y,{steps:15});await p.mouse.up()
 assert.equal(await node(kind).count(),1)
 await btn('整理节点').click()
}
async function layout(label){
 for(const [width,height] of [[1280,720],[1100,768],[390,844],[1440,900]]){
  await p.setViewportSize({width,height});await p.waitForTimeout(140)
  const fits=await p.evaluate(()=>{
   const stage=document.querySelector('.ge-stage').getBoundingClientRect()
   const nodes=[...document.querySelectorAll('.ge-node')]
   return document.body.scrollWidth<=innerWidth&&nodes.every(n=>{
    const b=n.getBoundingClientRect()
    const inline=n.querySelector('.ge-inline'),plot=n.querySelector('.ge-fx-plot')
    return b.left>=stage.left&&b.right<=stage.right&&b.top>=stage.top&&b.bottom<=stage.bottom&&
     (!plot||!inline||plot.getBoundingClientRect().bottom<=inline.getBoundingClientRect().top+1)
   })
  })
  assert(fits,label+' '+width+' overflow')
 }
}
await p.addInitScript(()=>{
 const post=MessagePort.prototype.postMessage
 MessagePort.prototype.postMessage=function(...args){
  const m=args[0]
  if(m?.type==='set'&&m.plan)window.patch=m.plan.patch
  return post.apply(this,args)
 }
 const base=window.AudioWorkletNode
 window.errors=[]
 window.AudioWorkletNode=class extends base{
  constructor(...args){
   super(...args)
   this.port.addEventListener('message',({data:m})=>{
    if(m.type==='meter')window.report=m
    else errors.push(m)
   })
   this.port.start()
  }
 }
})
try{
 await p.goto(pathToFileURL(resolve('dist/Partia.html')).href);await ready()
 await pick('Spectral Tide');await btn('组内节点').click();await play()
 await p.waitForFunction(()=>window.report?.unit==='phaser'&&report.view?.some(v=>v>0))
 await p.waitForFunction(()=>report.settings?.[4]>0&&document.querySelector('[data-type=phaser] .ge-fx-plot span').textContent.includes('Hz'))
 await shot('phaser')
 await btn('暂停扫描').click()
 await p.waitForFunction(()=>report.settings[4]===0)
 await btn('反向').click();await btn('继续扫描').click()
 await p.waitForFunction(()=>report.settings[4]<0)
 await btn('反向').click()
 await layout('Phaser')
 await select('扫描标尺','hz');await change('凹口间距',777)
 await select('扫描标尺','octave');await change('凹口间距',1.75)
 await change('偏移',-.27);await change('宽度',.72);await change('扫描速度',-1.36)
 const original=(await graph()).nodes.find(n=>n.kind==='phaser')
 assert.equal(original.fx.scale,'octave');assert.equal(original.fx.hz,777);assert.equal(original.fx.octave,1.75)
 assert.equal(original.fx.speed,-1.36);assert.equal(original.fx.width,.72);assert.equal(original.fx.offset,-.27)
 await node('phaser').getByRole('switch').click()
 await p.waitForFunction(()=>report.view[0]===1&&report.view[1]===.5)
 await node('phaser').getByRole('switch').click()
 await focus('phaser');await key('Control+d')
 const duplicated=await graph(),copy=duplicated.nodes.filter(n=>n.kind==='phaser')[1]
 assert.deepEqual(copy.fx,original.fx)
 assert.deepEqual(duplicated.links.filter(l=>l.to===copy.id).map(l=>l.port).sort(),['offset','partial','speed','width'])
 await key('Delete');assert.equal(await node('phaser').count(),1)
 await key('Control+z');assert.equal(await node('phaser').count(),2)
 await key('Control+y');assert.equal(await node('phaser').count(),1)
 await focus('phaser')
 await q('.ge-links button').filter({hasText:'扫描速度'}).click()
 await change('连接深度',-.73)
 assert.equal((await graph()).links.find(l=>l.port==='speed').depth,-.73)
 await panic()
 await q('.budget').click();await select('复音上限',-1)
 const entry=q('input[aria-label=自定义复音数]')
 await entry.fill('117');await entry.fill('0');assert.equal((await patch()).voices,117)
 await entry.fill('117');await shot('voices');await btn('完成').click()
 const before=await graph()
 await key('Control+s');await q('dialog input').first().fill('Phaser QA')
 const filename=await download('下载音色文件','scan.partia')
 assert.equal(fs.readFileSync(filename).subarray(0,4).toString(),'PTA7')
 await pick('Morph Check')
 await q('[data-qa=patch]').setInputFiles(filename)
 await p.waitForSelector('.toast:has-text("音色已载入")');await ready()
 assert.deepEqual(await graph(),before);assert.equal((await patch()).voices,117)
 await play();await panic()
 console.log('✓ Phaser modes and spacing recall, CV depth, bypass, duplicate, delete, history, PTA7 with 117 voices')
 for(const [type,name] of [['svf','Velvet Cut'],['delay','Echo Bloom']]){
  await pick(name);await play();await focus(type);await shot(type)
  await layout(name)
  if(type==='svf'){
   await p.waitForFunction(()=>report.unit==='svf'&&report.settings?.[0]>340)
   for(const mode of ['high','band','notch','low'])await select('滤波模式',mode)
   await change('共振 Q',4.75);await change('截止频率',520)
   await focus('eq');await select('均衡模式','bell');await change('均衡增益',-6)
   const {nodes}=await graph()
   assert.equal(nodes.find(n=>n.kind==='eq').fx.boost,-6)
   assert.equal(nodes.find(n=>n.kind==='svf').fx.q,4.75)
   await panic()
  }else{
   await change('延迟时间',320);await change('反馈',.35);await p.getByRole('switch',{name:'乒乓回声'}).click()
   await focus('chorus');await change('左右相差',90)
   const {nodes}=await graph()
   assert.equal(nodes.find(n=>n.kind==='delay').fx.pingPong,false)
   assert.equal(nodes.find(n=>n.kind==='chorus').fx.spread,.25)
   await p.mouse.click(4,4);await key('Space')
   await p.waitForFunction(()=>report.meter.held===0&&report.meter.notes===1)
   await p.waitForTimeout(330)
   assert(await p.evaluate(()=>report.meter.peakL>.0001))
   await p.waitForFunction(()=>report.meter.notes===0)
   await q('.export').click()
   const wav=new wave.WaveFile(fs.readFileSync(await download('导出音符','tail.wav')))
   assert.equal(wav.fmt.sampleRate,48000);assert.equal(wav.fmt.numChannels,2);assert.equal(wav.fmt.bitsPerSample,24)
   const [left,right]=wav.getSamples()
   assert(left.length>4*48000&&left.slice(4*48000).some(x=>Math.abs(x)>20))
   assert(left.slice(-512).every(x=>!x)&&right.slice(-512).every(x=>!x))
   console.log('✓ SVF, EQ, chorus and delay; 24-bit 48 kHz WAV tail',left.length,'frames')
  }
 }
 await pick('Init Saw');await play()
 await insert('phaser','source','osc','partial')
 await insert('delay','osc','out','audio')
 const {nodes,links}=await graph()
 for(const [kind,port,from,to] of [['phaser','partial','source','osc'],['delay','audio','osc','out']]){
  const id=nodes.find(n=>n.kind===kind).id
  assert(links.some(c=>c.port===port&&c.from===from&&c.to===id))
  assert(links.some(c=>c.port===port&&c.from===id&&c.to===to))
 }
 assert(await p.evaluate(()=>report.meter.peakL>.001))
 await panic()
 for(const threads of [2,4]){
  await q('.budget').click();await select('渲染线程',threads);await btn('完成').click()
  await pick('Echo Bloom');await play();await p.waitForTimeout(300)
  await key('Space')
  await p.waitForFunction(n=>report.lanes?.length===n&&!report.meter.held&&report.meter.notes===1,threads)
  await p.waitForTimeout(260)
  assert(await p.evaluate(()=>report.meter.peakL+report.meter.peakR>.0001))
  await q('.budget').click()
  await q('dialog').getByRole('button',{name:'全停'}).click()
  await p.waitForFunction(()=>report.meter.notes===0&&report.meter.peakL===0)
  await btn('完成').click()
  await p.waitForTimeout(350)
  assert(await p.evaluate(()=>!report.meter.peakL&&!report.meter.peakR))
 }
 console.log('✓ insertion on partial/audio wires, 2/4 Worker release and panic, four viewport widths')
 assert.deepEqual(await p.evaluate(()=>window.errors),[])
 assert.deepEqual(errors,[])
}catch(e){await shot('failure');console.error(errors,await q('.toast').allTextContents());throw e}
finally{await browser.close()}
