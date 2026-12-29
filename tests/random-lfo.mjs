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
 await q('[aria-label="LFO 波形"]').selectOption('random')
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
 await q('.ge-details').screenshot({path:'qa/random-lfo/live.png'})
 await stop()
 await q('.budget').click()
 await q('select[aria-label="渲染线程"]').selectOption('2')
 await btn('完成').click()
 await q('.hold').click()
 await live()
 await btn('音色设计').click()
 await q('.motion-button').click()
 await q('select[aria-label="全局波形"]').selectOption('random')
 await q('.master-lfo .lfo-sample').filter({hasText:'实时'}).waitFor()
 assert.deepEqual(errors,[])
 console.log('PASS Chrome · held samples',values,'rate change, 2-worker group + master display')
}catch(e){
 await page.screenshot({path:'qa/random-lfo/error.png'})
 console.error(errors)
 throw e
}finally{await browser.close()}
