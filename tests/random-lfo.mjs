import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdirSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']})
const page=await browser.newPage({viewport:{width:1350,height:850}})
page.setDefaultTimeout(6000)
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const q=s=>page.locator(s),btn=name=>page.getByRole('button',{name,exact:true})
const live=async()=>{await q('.lfo-sample').filter({hasText:'实时'}).waitFor();return q('.lfo-sample').innerText()}
const stop=async()=>{await btn('全停').click();await q('.lfo-sample').filter({hasText:'预览'}).waitFor()}
mkdirSync('qa/random-lfo',{recursive:true})
try{
 await page.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await q('[data-ready=yes]').waitFor()
 await btn('音色设计').click()
 assert.equal(await q('.lfo-panel [aria-label="平滑度"]').count(),0)
 await q('[aria-label="LFO 波形"]').selectOption('random')
 const groupSmooth=q('.lfo-panel [role=slider][aria-label="平滑度"]')
 assert.equal(await groupSmooth.getAttribute('aria-valuetext'),'0%')
 await groupSmooth.press('End')
 assert.equal(await groupSmooth.getAttribute('aria-valuetext'),'100%')
 await q('.lfo-panel').screenshot({path:'qa/random-lfo/smooth-group.png'})
 await groupSmooth.press('Home')
 await q('.hold').click()
 await live()
 await btn('组内节点').click()
 await q('.ge-node[data-unit=lfo] .bp-title b').click()
 await live()
 await stop()
 const values=[]
 for(let i=0;i<3;i++){
  await q('.hold').click()
  const label=await live()
  const value=Number(label.split(' ')[1])
  await page.waitForFunction(v=>Math.abs(Number(document.querySelector('.ge-probe .num')?.textContent)-v)<.0011,value)
  values.push(value)
  if(i<2)await stop()
 }
 assert(new Set(values).size>1,'retrigger repeated the same held value')
 await q('.ge-details button[aria-label="速率"]').click()
 await q('.ge-details input.value-box').fill('6')
 await page.keyboard.press('Enter')
 const before=await live()
 await page.waitForFunction(x=>document.querySelector('.lfo-sample')?.textContent!==x,before)
 const smooth=q('.ge-details button[aria-label="平滑度"]')
 const setSmooth=async v=>{
  await smooth.click()
  const field=q('.ge-details input[aria-label="平滑度 数值"]')
  await field.fill(String(v));await field.press('Enter')
  assert.equal(await smooth.innerText(),v+'%')
 }
 await setSmooth(50)
 await btn('精确编辑 LFO 曲线').click()
 assert.equal(await q('dialog input[aria-label="平滑度"]').inputValue(),'5000')
 await btn('关闭曲线编辑').click()
 await setSmooth(100)
 await page.waitForTimeout(100)
 const pairs=await page.evaluate(async()=>{
  const values=[]
  for(let i=0;i<16;i++){
   await new Promise(resolve=>requestAnimationFrame(resolve))
   values.push([Number(document.querySelector('.ge-probe .num').textContent),
    Number(document.querySelector('.lfo-sample').textContent.split(' ')[1])])
  }
  return values
 })
 assert(new Set(pairs.map(a=>a[0])).size>1)
 assert(pairs.every(([a,b])=>Math.abs(a-b)<.0011),JSON.stringify(pairs))
 await q('.ge-details').screenshot({path:'qa/random-lfo/live.png'})
 await stop()
 await btn('单次').click();assert(await smooth.isDisabled())
 await btn('单次').click();assert(await smooth.isEnabled())
 await q('.budget').click()
 await q('select[aria-label="渲染线程"]').selectOption('2')
 await btn('完成').click()
 await q('.hold').click()
 await live()
 await btn('音色设计').click()
 await q('.motion-button').click()
 await q('select[aria-label="全局波形"]').selectOption('random')
 await q('.master-lfo .lfo-sample').filter({hasText:'实时'}).waitFor()
 const globalSmooth=q('dialog [role=slider][aria-label="平滑度"]')
 await globalSmooth.press('End')
 assert.equal(await globalSmooth.getAttribute('aria-valuetext'),'100%')
 await btn('完成').click();await btn('全停').click()
 await page.keyboard.press('Control+s')
 await q('dialog input').first().fill('Random Smooth QA')
 const pending=page.waitForEvent('download')
 await btn('下载音色文件').click()
 const file='qa/random-lfo/smooth.partia'
 await (await pending).saveAs(file)
 await q('[data-qa=patch]').setInputFiles(file)
 await q('.toast:has-text("音色已载入")').waitFor()
 await q('[data-ready=yes]').waitFor()
 await q('.motion-button').click()
 assert.equal(await globalSmooth.getAttribute('aria-valuetext'),'100%')
 await btn('完成').click();await btn('组内节点').click()
 await q('.ge-node[data-unit=lfo] .bp-title b').click()
 assert.equal(await smooth.innerText(),'100%')
 assert.deepEqual(errors,[])
 console.log('PASS Chrome · held samples',values,'group/node/expanded/master smoothing + 2 workers + file recall')
}catch(e){
 await page.screenshot({path:'qa/random-lfo/error.png'})
 console.error(errors)
 throw e
}finally{await browser.close()}
