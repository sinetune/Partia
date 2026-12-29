"""Stage only Partia binaries, notices, checksums and instructions in dist."""
from pathlib import Path
import hashlib, json, shutil, zipfile

root=Path(__file__).resolve().parents[1]
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
stage=root/'dist'/'Windows-x64'
output=root/'dist'/f'Partia-{version}-Windows-x64.zip'
work=root/'work/native'
source=work/'out/package'
vst='Partia.vst3/Contents/x86_64-win/Partia.vst3'
files={'Partia.clap':source/'Partia.clap',vst:source/vst,
       'INSTALL.zh-CN.txt':root/'native/INSTALL.zh-CN.txt',
       'LICENSE':root/'LICENSE',
       'THIRD_PARTY.txt':work/'generated/THIRD_PARTY.txt'}
manifest=[]
for name,src in files.items():
    dst=stage/name
    dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(src,dst)
    manifest.append(hashlib.sha256(dst.read_bytes()).hexdigest()+'  '+name)
(stage/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8',newline='\n')
with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for name in [*files,'SHA256SUMS.txt']:
        z.write(stage/name,'Partia-'+version+'/'+name)
print('Windows x64 package:',output.relative_to(root),output.stat().st_size,'bytes')
