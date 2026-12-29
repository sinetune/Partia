import {build} from 'esbuild'
import fs from 'node:fs'
import wabt from 'wabt'
const api=await wabt()
const wat=api.parseWat('matrix.wat',fs.readFileSync('src/dsp/matrix.wat','utf8'),{simd:true})
wat.resolveNames();wat.validate()
const matrix=Buffer.from(wat.toBinary({write_debug_names:false}).buffer)
const js=async (file,define={})=>{
 const out=await build({entryPoints:[file],bundle:true,write:false,platform:'browser',target:'es2022',format:'iife',charset:'utf8',
 minify:true,treeShaking:true,define,legalComments:'inline'})
 return out.outputFiles[0].text
}
const [voice,worker,worklet]=await Promise.all([js('src/platform/voice-worker.ts'),js('src/platform/worker.ts'),js('src/platform/audio-worklet.ts')])
const licenses=[]
for(const lib of Object.keys(JSON.parse(fs.readFileSync('package.json','utf8')).dependencies)){
 const dir='node_modules/'+lib
 const pkg=JSON.parse(fs.readFileSync(dir+'/package.json','utf8'))
 const file=lib.startsWith('@audio/sinusoidal')?'build/AUDIOJS-LICENSE.txt':dir+'/'+fs.readdirSync(dir).find(f=>/^licen[sc]e/i.test(f))
 if(!fs.existsSync(file))throw Error('License file not found for '+lib)
 licenses.push(lib+' '+pkg.version+'  ·  '+pkg.license+'\n'+fs.readFileSync(file,'utf8'))
}
const plugin=process.argv.includes('--plugin')
if(plugin)licenses.unshift(...(await import('../native/licenses.mjs')).nativeNotices())
const thirdParty=licenses.join('\n\n————————————————\n\n')
const projectLicense=fs.readFileSync('LICENSE','utf8').trim()
const license='Partia\n\n'+projectLicense+'\n\n————————————————\n\n'+thirdParty
const main=await js('src/ui/app.tsx',{PARTIA_PLUGIN:String(plugin),VOICE_JS:JSON.stringify(voice),WORKER_JS:JSON.stringify(worker),WORKLET_JS:JSON.stringify(worklet),MATRIX_B64:JSON.stringify(matrix.toString('base64')),LICENSES_TEXT:JSON.stringify(license)})
const font=(name,file,weight)=>"@font-face{font-family:'"+name+"';font-weight:"+weight+";font-display:swap;src:url(data:font/woff2;base64,"+fs.readFileSync('node_modules/@fontsource'+file).toString('base64')+") format('woff2')}"
const css=['ui','workbench','responsive','blueprint','grid'].map(name=>fs.readFileSync('src/ui/'+name+'.css','utf8')).join('\n')
const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5"><meta name="theme-color" content="#11151b"><meta name="color-scheme" content="dark"><title>PARTIA · 分音合成器</title><style>'+
 font('Space','-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2','300 700')+font('Plex','/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2','500')+css+'</style></head><body><div id="app"></div><noscript>请启用 JavaScript 运行合成器。</noscript><script>'+main.replace(/<\/script/gi,'<\/script')+'</script></body></html>'
const dir=plugin?'work/native/generated':'dist'
fs.mkdirSync(dir,{recursive:true})
const policy=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; font-src data:; img-src blob: data:; worker-src blob:">`
fs.writeFileSync(dir+(plugin?'/editor.html':'/Partia.html'),plugin?html.replace('<head>','<head>'+policy):html)
fs.writeFileSync(dir+'/THIRD_PARTY.txt',thirdParty)
fs.writeFileSync(dir+'/LICENSE',projectLicense+'\n')
console.log(plugin?'Native editor':'Partia.html',Math.round(Buffer.byteLength(html)/1024),'KiB')
