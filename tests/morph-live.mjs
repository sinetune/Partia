import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

// Exercise the real file:// slider, playing voice and output analyser. Reading
// meter.amount alone would not catch a stale bank or a disconnected control.
const edge=process.argv.includes('edge')
const executablePath=process.env.CHROME_PATH||(edge?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe')
const browser=await chromium.launch({executablePath,headless:true,args:['--mute-audio']})
const page=await browser.newPage({viewport:{width:1440,height:900}})
page.setDefaultTimeout(6000)
const errors=[],runs=[]
page.on('pageerror',e=>errors.push(e.message))
await page.addInitScript(()=>{
 const make=AudioContext.prototype.createAnalyser
 AudioContext.prototype.createAnalyser=function(){
  return window.scope=make.call(this)
 }
 window.faults=[]
 const AW=window.AudioWorkletNode
 window.AudioWorkletNode=class extends AW {
  constructor(...args){
   super(...args)
   this.port.addEventListener('message',({data})=>{
    if(data.type==='meter')window.latest=data
    else if(data.type==='error'||data.type==='busy')window.faults.push(data)
   })
   this.port.start()
  }
 }
})
try{
 await page.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await page.waitForSelector('[data-ready=yes]')
 await page.locator('.preset-btn').click()
 await page.locator('dialog .library-item').filter({hasText:'Morph Check'}).click()
 await page.waitForSelector('[data-ready=yes]')
 const slider=page.locator('.bp-node[data-node=in] input[aria-label=Morph]')
 for(const threads of [1,2,4]){
  if(threads!==1){
   await page.locator('.budget').click()
   await page.locator('select[aria-label="渲染线程"]').selectOption(String(threads))
   await page.getByRole('button',{name:'完成',exact:true}).click()
  }
  await page.keyboard.press('Space')
  await page.waitForFunction(n=>window.latest?.meter.notes===1&&latest.meter.note===69&&(latest.lanes?.length??1)===n,threads)
  const points=[]
  for(const amount of [0,.25,.5,.75,1,.5,0]){
   await slider.evaluate((el,m)=>{
    el.value=String(m*10000)
    el.dispatchEvent(new Event('input',{bubbles:true}))
   },amount)
   await page.waitForFunction(m=>latest.capacity===16&&Math.abs(latest.meter.amount-m)<.0001,amount)
   // Allow the output analyser's entire 2048-frame window to turn over.
   await page.waitForTimeout(145)
   const sample=await page.evaluate(()=>{
    const buf=new Float32Array(scope.fftSize)
    scope.getFloatTimeDomainData(buf)
    const crossings=[]
    for(let i=1;i<buf.length;i++){
     if(buf[i-1]<0&&buf[i]>=0)crossings.push(i-buf[i]/(buf[i]-buf[i-1]))
    }
    const rate=scope.context.sampleRate
    return {rate,notes:latest.meter.notes,peak:Math.max(...buf),cycles:crossings.length-1,
     hz:rate*(crossings.length-1)/(crossings.at(-1)-crossings[0]),underruns:latest.underruns??0}
   })
   const expected=440*1.25**amount
   assert(sample.cycles>=10&&sample.notes===1&&sample.peak>.01,JSON.stringify(sample))
   assert(Math.abs(sample.hz-expected)<.6,JSON.stringify({amount,expected,...sample}))
   points.push({amount,expected,...sample})
  }
  await page.keyboard.press('Space')
  await page.waitForFunction(()=>latest.meter.notes===0&&latest.meter.peakL===0&&latest.meter.peakR===0)
  runs.push({threads,points})
  console.log(browser.version(),threads,points.map(s=>s.hz.toFixed(3)).join(' → '),'Hz', 'underruns',points.at(-1).underruns)
 }
 assert.deepEqual(await page.evaluate(()=>window.faults),[])
 assert.deepEqual(errors,[])
 const dir='qa/'+(edge?'edge':'chrome')
 mkdirSync(dir,{recursive:true})
 writeFileSync(dir+'/morph-live.json',JSON.stringify({browser:browser.version(),runs},null,2))
}finally{await browser.close()}
