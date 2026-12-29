import {spawnSync} from 'node:child_process'
const bash=process.env.PARTIA_GIT_BASH||'C:/Program Files/Git/bin/bash.exe'
const r=spawnSync(bash,['native/build.sh'],{stdio:'inherit',windowsHide:true})
if(r.error)throw r.error
process.exitCode=r.status??1
