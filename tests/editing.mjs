import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const edge=process.argv.includes('edge'),dir='qa/'+(edge?'edge':'chrome')
fs.mkdirSync(dir,{recursive:true})
const b=await chromium.launch({executablePath:process.env.CHROME_PATH||(edge?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe'),headless:true,args:['--mute-audio']})
const p=await b.newPage({viewport:{width:1440,height:900}})
p.setDefaultTimeout(5000)
const errors=[]
p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
const q=s=>p.locator(s),btn=s=>p.getByRole('button',{name:s,exact:true})
const view=async label=>p.screenshot({path:dir+'/edit-'+label+'.png'})
const choose=(name,v)=>q('select[aria-label="'+name+'"]').selectOption(String(v))
await p.addInitScript(()=>{
 const post=MessagePort.prototype.postMessage
 MessagePort.prototype.postMessage=function(...args){
  const message=args[0]
  if(message.type==='set'&&message.plan)window.patch=message.plan.patch
  return post.apply(this,args)
 }
})
async function change(name,val){
 await btn(name).click()
 const field=q('input[aria-label="'+name+' 数值"]')
 await field.fill(String(val));await field.press('Enter')
}
const data=async()=>{await p.waitForTimeout(90);return p.evaluate(()=>patch)}
const curve=async()=>(await data()).groups[0].lfo
const undo=()=>p.keyboard.press('Control+z')
const move=async(a,b)=>{await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...b,{steps:8});await p.mouse.up()}
try{
 await p.goto(pathToFileURL(resolve('dist/Partia.html')).href)
 await p.waitForSelector('[data-ready=yes]')
 await p.keyboard.press('Space')
 await p.waitForFunction(()=>window.patch)
 const groups=q('.bp-node[data-node^="g:"]')
 await groups.nth(1).locator('.bp-title b').click()
 await p.keyboard.press('Delete')
 assert.equal(await groups.count(),2);assert.equal(await q('.bp-title').filter({hasText:'低频'}).count(),0)
 await undo();assert.equal(await groups.count(),3)
 await groups.first().locator('.bp-title b').click()
 await groups.last().locator('.bp-title b').click({modifiers:['Shift']})
 await p.keyboard.press('Delete')
 assert.equal(await groups.count(),1)
 await p.keyboard.press('Delete');assert.equal(await groups.count(),1)
 await undo();assert.equal(await groups.count(),3)
 await q('input[aria-label=分音组名称]').focus()
 await p.keyboard.press('Delete');assert.equal(await groups.count(),3)
 await q('.bp-stage').click({position:{x:30,y:30}})
 await q('select[aria-label=定位连线]').selectOption({index:2})
 await p.keyboard.press('Delete')
 assert.equal(await q('[data-wire^="bus:"]').count(),2)
 await undo()
 await btn('音色设计').click()
 for(const [label,prop] of [['相位','phase'],['频偏','ratio'],['振幅','amp']]){
  await btn(label).click()
  const a=(await data()).partials
  await q('.source-a .panel-top button.icon').click()
  const c=(await data()).partials
  assert(c.some((x,i)=>x[prop]!==a[i][prop]))
  for(const key of ['phase','ratio','amp'].filter(k=>k!==prop))assert.deepEqual(c.map(x=>x[key]),a.map(x=>x[key]))
  await undo()
  assert.deepEqual((await data()).partials,a)
 }
 await btn('相位').click()
 const area=await q('[data-qa=harmonics]').boundingBox()
 await p.keyboard.down('Shift')
 await move([area.x+38,area.y+30],[area.x+90,area.y+34]);await p.keyboard.up('Shift')
 await btn('随机选中分音相位').click()
 const values=(await data()).partials
 assert(values[1].phase!==0||values[0].phase!==0)
 assert.equal(values.at(-1).phase,0)
 await view('phase')
 console.log('Delete on group, multiselect, cable and text editing, randomized fields and selections passed')
 await choose('LFO 波形','curve')
 await btn('精确编辑 LFO 曲线').click()
 const box=await q('dialog [data-qa=large-curve]').boundingBox()
 const pos=(x,y)=>[box.x+20+x*(box.width-40),box.y+20+(1-y)/2*(box.height-40)]
 await move(pos(.2,-.45),pos(.227,.3))
 const a=await curve(),idx=a.positions.findIndex(v=>Math.abs(v-.227)<.003)
 assert(idx>0&&Math.abs(a.points[idx]-.3)<.01)
 await change('控制点时间',22.123)
 await change('控制点数值',-.44321)
 const d=await curve()
 assert.equal(d.positions[idx],.22123);assert.equal(d.points[idx],-.44321)
 await p.keyboard.down('Shift');await move(pos(.22123,-.44321),pos(.30123,-.2));await p.keyboard.up('Shift')
 const fine=await curve();assert(Math.abs(fine.positions[idx]-.22923)<.001)
 await p.keyboard.down('Alt');await move(pos(.17,.6),pos(.17,-.15));await p.keyboard.up('Alt')
 assert((await curve()).bends.some(v=>v>.6))
 await view('curve')
 await p.mouse.click(...pos(fine.positions[idx],fine.points[idx]),{button:'right'})
 assert.equal((await curve()).points.length,a.points.length-1)
 await undo();assert.equal((await curve()).points.length,a.points.length)
 await btn('关闭曲线编辑').click()
 await btn('组内节点').click()
 await choose('齐奏层数',5)
 await change('失谐 ±',17.5)
 await view('unison')
 assert.equal((await data()).groups[0].grid.nodes.find(n=>n.kind==='osc').unison.detune,17.5)
 await p.keyboard.press('Control+s')
 await q('dialog input').first().fill('Curve + Unison')
 const dl=p.waitForEvent('download')
 await btn('下载音色文件').click()
 const file=dir+'/curve.partia';await (await dl).saveAs(file)
 assert.equal(fs.readFileSync(file).subarray(0,4).toString(),'PTA6')
 const expected=await data()
 await q('[data-qa=patch]').setInputFiles(file)
 await p.waitForSelector('.toast:has-text("音色已载入")')
 await p.waitForSelector('[data-ready=yes]')
 const got=await data()
 assert.deepEqual(got.groups[0].grid,expected.groups[0].grid)
 assert.deepEqual(got.groups[0].lfo,expected.groups[0].lfo)
 assert.deepEqual(errors,[])
 console.log('precise XY, shift, bend, deletion, undo and Unison/curve recall passed')
}catch(e){await view('error');throw e}finally{await b.close()}
