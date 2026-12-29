import fs from 'node:fs'

/** Include notices with the shipped files and in the embedded help panel. */
export function nativeNotices(){
 const root='work/native/',llvm='tools/llvm-mingw-20261215-ucrt-x86_64/'
 const notices=[]
 const add=(name,path,transform=s=>s)=>{
  const text=fs.readFileSync(root+path,'utf8').replace(/\r/g,'')
  notices.push(name+'\n\n'+transform(text).trim())
 }
 for(const [name,path] of [
  ['CLAP 1.2.11','clap/LICENSE'],
  ['clap-wrapper 0.18.0 · local source adaptations in native/prepare.py','clap-wrapper/LICENSE'],
  ['Steinberg VST 3 SDK 3.8.1','vst3sdk/LICENSE.txt'],
  ['nlohmann/json 3.12.0','json/LICENSE.MIT'],
  ['miniz 3.0.2','miniz/LICENSE'],
  ['webview 0.12.0 · local loader and permission adaptations in native/prepare.py','webview/LICENSE'],
  ['Microsoft WebView2 SDK 1.0.3537.50','webview2/LICENSE.txt'],
  ['Microsoft WebView2 notices','webview2/NOTICE.txt'],
 ])add(name,'deps/'+path)
 add('fmt · bundled by clap-wrapper','deps/clap-wrapper/libs/fmt/fmt/format.h',s=>s.split('*/')[0].slice(2))
 add('PreSonus plug-in extensions','deps/clap-wrapper/libs/psl/README.md')
 add('ARA interface notices · bundled by clap-wrapper','deps/clap-wrapper/src/detail/ara/ara.h',s=>s.split('//!')[0].replace('#pragma once','').replace('#include <clap/clap.h>',''))
 add('LLVM runtime, libc++',''+llvm+'LICENSE.TXT')
 for(const f of ['COPYING.MinGW-w64-runtime.txt','COPYING.winpthreads.txt','COPYING.MinGW-w64.txt'])
  add('MinGW-w64 · '+f,llvm+'x86_64-w64-mingw32/share/mingw32/'+f)
 return notices
}
