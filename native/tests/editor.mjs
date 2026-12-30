// This harness starts only our headless Win32 host. Its WebView2 profile,
// temporary debugger listener and all test files are isolated from any DAW.
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import {resolve} from 'node:path'
import {createServer} from 'node:net'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
import {inflateSync} from 'node:zlib'

const format=process.argv[2]||'clap'
const smoke=process.argv.includes('--smoke')
assert(['clap','vst3'].includes(format))
const root=resolve('work/native/out'),dir=resolve('qa/native',format)
fs.mkdirSync(dir,{recursive:true})
const socket=createServer()
await new Promise(ok=>socket.listen(0,'127.0.0.1',ok))
const port=socket.address().port
await new Promise(ok=>socket.close(ok))
const base='http://127.0.0.1:'+port
const cp=spawn(resolve(root,'partia_test_host.exe'),[format,'gui'],{
 cwd:root,windowsHide:true,env:{...process.env,
  WEBVIEW2_USER_DATA_FOLDER:resolve(dir,'profile'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows'}
})
const done=new Promise(resolve=>cp.on('exit',(code,signal)=>resolve({code,signal})))
const delay=t=>new Promise(r=>setTimeout(r,t))
const errors=[],meters=[]
let last,exited,sequence=0,ack=0,browser,page
done.then(result=>exited=result)
let stderr=''
cp.stderr.on('data',b=>stderr+=b.toString())
createInterface({input:cp.stdout}).on('line',line=>{
 if(line.startsWith('M ')){
  const [,peak,morph,edits,blocks]=line.split(' ').map(Number)
  last={peak,morph,edits,blocks};meters.push(last)
 }else if(line.startsWith('DONE '))ack=+line.split(' ')[1]
 else console.log(line)
})
async function until(predicate,reason,timeout=6500){
 const start=Date.now()
 while(Date.now()-start<timeout){
  if(await predicate())return
  if(exited)throw Error('Host exited '+JSON.stringify(exited)+stderr)
  await delay(42)
 }
 throw Error(reason+' '+JSON.stringify(last)+' '+stderr.slice(-500))
}
async function command(cmd){
 const file=resolve(root,'gui_'+format+'.in')
 fs.writeFileSync(file+'.tmp',cmd+'\n')
 fs.renameSync(file+'.tmp',file)
 const n=++sequence
 await until(()=>ack===n,'no acknowledgement of '+cmd,16000)
}
async function attach(){
 await until(async()=>{
  try{return (await (await fetch(base+'/json/list')).json()).some(t=>t.type==='page')}
  catch{return false}
 },'WebView2 did not open',18000)
 browser=await chromium.connectOverCDP(base,{timeout:12000})
 page=browser.contexts()[0].pages().find(p=>!p.isClosed())
 assert(page)
 page.setDefaultTimeout(6000)
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text().slice(0,220))})
 await page.waitForSelector('[data-ready=yes]',{timeout:15000})
 await page.getByText('宿主输出',{exact:true}).waitFor()
 console.log('Native editor',page.url().slice(0,60),await page.title(),await page.locator('.preset-btn').innerText())
}
const q=s=>page.locator(s)
const btn=name=>page.getByRole('button',{name,exact:true})
const shot=async label=>{await delay(300);await page.screenshot({path:dir+'/'+label+'.png',timeout:7500})}
const pick=async name=>{
 await q('.preset-btn').click()
 await q('.library-item').filter({hasText:name}).click()
 await q('[data-ready=yes]').waitFor()
 await until(async()=>(await q('.preset-btn').innerText()).includes(name),'wrong preset')
}
const state=async()=>{
 await command('save')
 const bytes=fs.readFileSync(resolve(root,'gui_'+format+'.pan'))
 assert.equal(bytes.subarray(0,4).toString(),'PAN1')
 const json=inflateSync(bytes.subarray(8))
 assert.equal(json.length,bytes.readUInt32LE(4))
 return JSON.parse(json.toString())
}
const sound=()=>until(()=>last?.peak>.0001,'No signal')
const quiet=()=>until(()=>last&&last.peak===0,'Stuck note')
try{
 await attach()
 if(!smoke)await shot('initial')
 await command('on');await sound()
 await q('[data-midi="69"].held').waitFor()
 if(smoke)await shot('host-note')
 console.log('host MIDI peak',last.peak)
 await command('off');await quiet()
 await q('[data-midi="69"].held').waitFor({state:'detached'})
 console.log('host key 69 lit, Note Off returned to silence and cleared key highlight')
 if(process.argv.includes('--chord')){
  await btn('音色设计').click()
  await q('select[aria-label="LFO 波形"]').selectOption('random')
  await q('.lfo-panel [role=slider][aria-label="平滑度"]').press('End')
  await command('on');await sound()
  await q('.lfo-sample').filter({hasText:'实时'}).waitFor()
  const lfo=(await state()).patch.groups[0].lfo
  assert.equal(lfo.shape,'random');assert.equal(lfo.smoothing,1)
  await command('off');await quiet()
  console.log('PASS live random LFO and 100% smoothing in host state')
  await q('[data-qa=patch]').setInputFiles(resolve('docs/Chord Study.partia'))
  await page.waitForFunction(()=>document.querySelector('.preset-btn')?.textContent.includes('Chord Study')&&document.querySelector('[data-ready=yes]'))
  const focus=async()=>{
   await btn('组内节点').click()
   await q('.ge-node[data-type=chord] .bp-title b').click()
  }
  await focus()
  await command('on');await sound()
  await page.waitForFunction(()=>document.querySelector('.ge-probe .num')?.textContent.includes('64 / 64'))
  await btn('调性吸附').click()
  await page.waitForFunction(()=>document.querySelector('.ge-probe .num')?.textContent.includes('16 / 16'))
  assert.equal(await q('.chord-notes').textContent(),'C  D  E  G  A')
  await q('select[aria-label="调式"]').selectOption({label:'五声小调'})
  await q('select[aria-label="固定主音"]').selectOption({label:'A'})
  await command('off');await quiet()
  const chord=s=>s.patch.groups[0].grid.nodes.find(n=>n.kind==='chord').fx
  const saved=chord(await state())
  assert.equal(saved.mode,'snap');assert.equal(saved.tonic,9)
  assert.deepEqual(saved.scale,[0,3,5,7,10])
  await browser.close();browser=null
  await command('recall');await attach()
  await focus()
  assert.equal(await q('.chord-notes').textContent(),'A  C  D  E  G')
  assert.deepEqual(chord(await state()),saved)
  await command('on');await sound()
  await command('off');await quiet()
  console.log('PASS Chord Study stack, live snap, A minor pentatonic, new instance restore and release')
 }
 if(process.argv.includes('--wave')){
  await q('[data-qa=patch]').setInputFiles(resolve('docs/Amber Motion.partia'))
  await page.waitForFunction(()=>document.querySelector('.preset-btn')?.textContent.includes('Amber Motion')&&document.querySelector('[data-ready=yes]'))
  await btn('组内节点').click()
  await q('.ge-node[data-unit=main] .bp-title b').click()
  await btn('打开波表编辑器').click()
  await command('on');await sound()
  await page.waitForFunction(()=>document.querySelector('.wt-window .wt-display span')?.textContent.includes('实时'))
  await q('.wt-window select[aria-label="波形 Warp"]').selectOption('squeeze')
  await q('.wt-window button[aria-label="Warp 量"]').click()
  await q('.wt-window input.value-box').fill('31')
  await page.keyboard.press('Enter')
  await delay(450)
  await sound()
  await command('off');await quiet()
  const custom=await state()
  const source=p=>p.patch.groups[0].grid.nodes.find(n=>n.id==='main').wave
  assert.equal(source(custom).warp,'squeeze')
  assert.equal(source(custom).amount,.31)
  assert.equal(custom.format,2)
  assert.equal(custom.layers[0].steps.find(s=>s.u.id==='main').waveBank.frames,4)
  await browser.close();browser=null
  await command('recall');await attach()
  await btn('组内节点').click()
  await q('.ge-node[data-unit=main] .bp-title b').click()
  await btn('打开波表编辑器').click()
  assert.equal(await q('.wt-window select[aria-label="波形 Warp"]').inputValue(),'squeeze')
  assert.equal(await q('.wt-window button[aria-label="Warp 量"]').innerText(),'31%')
  await command('on');await sound()
  await command('off');await quiet()
  console.log('PASS embedded custom table, modulation, live Warp edit, save, new instance restore and release')
  await btn('关闭波表编辑器').click()
  await q('[data-qa=patch]').setInputFiles(resolve('docs/Cycle Saw.partia'))
  await page.waitForFunction(()=>document.querySelector('.preset-btn')?.textContent.includes('Cycle Saw')&&document.querySelector('[data-ready=yes]'))
  await q('.ge-node[data-type=osc] .bp-title b').click()
  await command('on');await sound()
  await page.waitForFunction(()=>document.querySelector('.cycle-note')?.textContent.includes('查表生效'))
  await command('morph 0.33')
  await page.waitForFunction(()=>document.querySelector('.cycle-note')?.textContent.includes('逐分音'))
  await sound()
  await command('off');await quiet()
  console.log('PASS native periodic cache meter and held-note Morph fallback')
 }
 if(process.argv.includes('--unison')){
  await pick('Wide Saw')
  await btn('组内节点').click()
  await q('.ge-node[data-type=osc] .bp-title b').click()
  await command('on');await sound()
  await q('.uni-mode select').selectOption('hz')
  await btn('逐层精调').click()
  await btn('第 2 层音高').click()
  await q('.uni-window input.value-box').fill('-6.75')
  await page.keyboard.press('Enter')
  await btn('关闭逐层精调').click()
  await command('morph 0.25')
  await delay(240)
  await sound()
  const custom=await state()
  const osc=d=>d.patch.groups[0].grid.nodes.find(n=>n.kind==='osc').unison
  assert.equal(osc(custom).mode,'hz')
  assert.equal(osc(custom).voices[1].hz,-6.75)
  assert.equal(custom.layers[0].steps.find(s=>s.u.kind==='osc').unisonPlan.voices[1].hz,-6.75)
  await command('off');await quiet()
  await browser.close();browser=null
  await command('recall');await attach()
  await btn('组内节点').click()
  await q('.ge-node[data-type=osc] .bp-title b').click()
  await btn('逐层精调').click()
  assert.equal(await btn('第 2 层音高').innerText(),'-6.75')
  await command('on');await sound()
  await command('off');await quiet()
  console.log('PASS held MIDI edit, host automation, manual Hz and new-instance recall')
 }
 if(!smoke){
 await btn('组内节点').click()
 await pick('Spectral Tide')
 await page.keyboard.press('Space')
 await sound()
 await page.waitForFunction(()=>document.querySelector('.ge-probe .num')?.innerText.includes('根'))
 await shot('phaser')
 await page.keyboard.press('Escape')
 await quiet()
 console.log('screen keyboard and live partial probe passed')
 await command('resize 1100 720')
 await page.waitForFunction(()=>innerWidth===1100&&innerHeight===720&&document.body.scrollWidth<=innerWidth)
 await command('resize 1280 800')
 await page.waitForFunction(()=>innerWidth===1280)
 await command('on');await sound()
 await q('[aria-label="扫描标尺"]').selectOption('hz')
 await q('.ge-details button[aria-label="凹口间距"]').click()
 await q('.ge-details input.value-box').fill('740')
 await page.keyboard.press('Enter')
 await delay(240)
 const check1=await state()
 const unit=p=>p.patch.groups[0].grid.nodes.find(n=>n.kind==='phaser')
 assert.equal(unit(check1).fx.hz,740)
 assert.equal(unit(check1).fx.scale,'hz')
 await sound()
 await q('nav').getByRole('button',{name:'蓝图',exact:true}).click()
 await command('morph 0.625')
 const slider=q('[data-node=in] input[aria-label=Morph]')
 await until(async()=>await slider.inputValue()==='6250','host automation not displayed')
 const preEdit=last.edits
 await slider.evaluate(el=>{
  el.value='2800';el.dispatchEvent(new Event('input',{bubbles:true}))
 })
 await until(()=>Math.abs(last.morph-.28)<.001&&last.edits>preEdit,'automation did not reach the host')
 console.log('resize, held-key edits and two-way automation passed',last.morph)
 await browser.close();browser=null
 await command('close')
 await delay(360)
 await sound()
 await command('off');await quiet()
 await command('open');await attach()
 assert.equal(await sliderValue(), '2800')
 assert.equal(unit(await state()).fx.hz,740)
 console.log('closed GUI during host note, audio continued, reopened edited state')
 await q('[data-qa=patch]').setInputFiles(resolve('work/native/generated/matrix.partia'))
 await page.waitForFunction(()=>document.querySelector('.preset-btn')?.textContent.includes('Partia Route QA')&&document.querySelector('[data-ready=yes]'))
 await delay(420)
 await command('on');await sound()
 await shot('routes')
 const custom=await state()
 assert.equal(custom.patch.name,'Partia Route QA')
 assert.equal(custom.patch.voices,0)
 assert.equal(custom.patch.quality,2)
 assert.equal(custom.patch.partials.at(-1).id,513)
 assert.equal(custom.patch.routes.length,8)
 assert.equal(custom.patch.routes[0].edits['513_513'],-.43)
 assert.equal(custom.material.clip.name,'Local fixture.wav')
 await browser.close();browser=null
 await command('recall')
 await attach()
 assert.match(await q('.preset-btn').innerText(),/Partia Route QA/)
 const restored=await state()
 assert.deepEqual(restored.patch,custom.patch)
 assert.deepEqual(restored.material,custom.material)
 await command('on');await sound()
 await btn('组内节点').click()
 assert.equal(await q('.ge-node[data-type=phaser]').count(),1)
 assert.equal(await q('select[aria-label=扫描标尺]').inputValue(),'octave')
 await shot('restored')
 await command('off');await quiet()
 console.log('custom .partia file and PCM, 8 routes, 2x, unlimited, new instance + UI restore passed')
 }
 assert.deepEqual(errors,[])
 await command('quit')
 const r=await done
 assert.equal(r.code,0)
 console.log('PASS',format,meters.length,'host meters')
}catch(e){
 console.error('UI errors',errors,'host',last,'stderr',stderr.slice(-750))
 if(page&&!page.isClosed()){
  console.error('DOM',(await page.locator('body').innerText({timeout:1500}).catch(()=>'' )).slice(0,380))
  await shot('failure').catch(()=>{})
 }
 throw e
}finally{
 if(!exited)await command('quit').catch(()=>{})
 if(!exited&&await Promise.race([done.then(()=>false),delay(4000).then(()=>true)]))cp.kill()
 await browser?.close().catch(()=>{})
}
async function sliderValue(){return q('[data-node=in] input[aria-label=Morph]').inputValue()}
