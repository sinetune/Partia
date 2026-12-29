import fs from "node:fs"
fs.mkdirSync("qa",{recursive:true})
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']})
try{
 const p=await b.newPage({viewport:{width:1440,height:900}})
 p.on('console',x=>console.log(x.type(),x.text().slice(0,370)))
 p.on('pageerror',e=>console.error(e.message,e.stack?.slice(0,200)))
 p.setDefaultTimeout(2500)
 await p.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await p.getByRole('button',{name:'音色设计',exact:true}).click()
 await p.waitForTimeout(750)
 console.log((await p.locator('body').innerText()).slice(0,60))
 console.log('files',await p.evaluate(()=>[window.isSecureContext,typeof AudioWorklet,document.querySelectorAll('canvas').length]))
 await p.keyboard.down('f')
 await p.waitForTimeout(900)
 console.log('hold',await p.locator('.power').first().innerText(),await p.locator('.budget').innerText(),await p.locator('.toast').allInnerTexts())
 await p.keyboard.up('f')
 for(const res of [[1440,900],[1280,720],[1100,768],[390,844]]){
  const [width,height]=res
  await p.setViewportSize({width,height});await p.waitForTimeout(120)
  console.log('layout',res,await p.evaluate(()=>[document.body.scrollWidth,document.body.scrollHeight]))
  await p.screenshot({path:'qa/editor-'+width+'.png',fullPage:true})
 }
 for(const view of ['蓝图','组内节点']){
 await p.locator('nav').getByRole('button',{name:view,exact:true}).click()
 for(const [width,height] of [[1440,900],[1280,720],[1100,768],[390,844]]){
  await p.setViewportSize({width,height});await p.waitForTimeout(160)
  const layout=await p.evaluate(()=>{
   const board=document.querySelector('.bp-stage').getBoundingClientRect()
   return document.body.scrollWidth<=innerWidth&&[...document.querySelectorAll('.bp-node')].every(n=>{
    const b=n.getBoundingClientRect()
    return b.left>=board.left&&b.right<=board.right&&b.top>=board.top&&b.bottom<=board.bottom
   })
  })
  if(!layout)throw Error(view+' overflow '+width)
  console.log(view+' fits',width,height)
  await p.screenshot({path:'qa/'+(view==='蓝图'?'blueprint':'grid')+'-'+width+'.png',fullPage:true})
 }
 }
} finally{await b.close()}
