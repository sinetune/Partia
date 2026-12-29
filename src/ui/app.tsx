import {render} from 'preact'
import {useEffect,useState} from 'preact/hooks'
import {S,useStudio} from './studio'
import {colors} from '../dsp/model'
import {Editor} from './editor'
import {Header,Nav,Sidebar,Keyboard,useMusicKeys} from './shell'
import {Dialogs} from './dialogs'
import {GridEditor} from './grid-editor'
import {Blueprint} from './blueprint'
import {Stack,Routing} from './workbench'
import {TriangleAlert,CloudUpload,Check,X} from 'lucide-preact'
function App(){
 useStudio();useMusicKeys()
 const [drag,setDrag]=useState(false)
 useEffect(()=>{
  const isFile=(e:DragEvent)=>e.dataTransfer?.types.includes('Files')
  const enter=(e:DragEvent)=>{if(isFile(e)){e.preventDefault();setDrag(true)}}
  const leave=(e:DragEvent)=>{if(!e.relatedTarget)setDrag(false)}
  const drop=(e:DragEvent)=>{
   if(!isFile(e))return
   e.preventDefault();setDrag(false)
   const file=e.dataTransfer?.files[0];if(file)void S.file(file)
  }
  window.addEventListener('dragover',enter)
  window.addEventListener('dragleave',leave)
  window.addEventListener('drop',drop)
  S.start()
  return ()=>{window.removeEventListener('dragover',enter);window.removeEventListener('dragleave',leave);window.removeEventListener('drop',drop)}
 },[])
 return <div class="studio" data-ready={!!S.bank&&!S.analyzing?"yes":"no"} style={{'--group':colors[S.g.color]}}>
  <Header/><Nav/>
  {S.view==='blueprint'?<Blueprint/>:S.view==='grid'||S.view==='stack'&&S.g.grid?<GridEditor key={S.g.id}/>:<div class="work"><Sidebar/>{S.view==='edit'?<Editor/>:S.view==='stack'?<Stack/>:<Routing/>}</div>}
  <Keyboard/>
  <input hidden ref={e=>{S.clipInput=e??undefined}} data-qa="clip" type="file" accept="audio/*,.wav,.flac,.mp3,.aif,.aiff,.ogg,.m4a" onChange={e=>{const file=e.currentTarget.files?.[0];if(file)S.file(file);e.currentTarget.value=''}}/>
  <input hidden ref={e=>{S.patchInput=e??undefined}} data-qa="patch" type="file" accept=".partia" onChange={e=>{const file=e.currentTarget.files?.[0];if(file)S.file(file);e.currentTarget.value=''}}/>
  {S.dialog&&<Dialogs key={S.dialog}/>}
  {drag&&<div class="drop-cover"><CloudUpload/>松开导入音频或音色</div>}
  {S.toast&&!S.dialog&&<div role="status" class={'toast'+(S.issue?' issue':'')}>{S.issue?<TriangleAlert/>:<Check/>}<span>{S.toast}</span><button class="icon" onClick={()=>{S.toast='';S.notify()}}><X size={15}/></button></div>}
 </div>
}
render(<App/>,document.getElementById('app')!)
