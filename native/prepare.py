"""Fetch pinned, hash-checked dependencies and tools under work/native only."""
import hashlib, os, shutil, subprocess, sys
from pathlib import Path
root = Path(__file__).resolve().parents[1]
work = root / "work/native"
tools, deps, dl = (work / d for d in ("tools", "deps", "dl"))
for d in (tools, deps, dl, work/"generated"):
    d.mkdir(exist_ok=True, parents=True)

def fetch(url, name, checksum):
    target = dl / name
    if not target.exists():
        subprocess.run(["curl","--fail","-sSL","--retry","3","--max-time","600",url,"-o",str(target)+".part"],check=True)
        Path(str(target)+".part").replace(target)
    with target.open("rb") as f:
        value=hashlib.file_digest(f,"sha256").hexdigest()
    if value!=checksum:raise RuntimeError("SHA256 mismatch in "+str(target))
    return target

def unzip(url, name, checksum, dest, sample):
    path=fetch(url,name,checksum)
    if not (dest/sample).is_file():
        subprocess.run([sys.executable,"-m","zipfile","-e",str(path),str(dest)],check=True)

llvm="llvm-mingw-20261215-ucrt-x86_64"
unzip("https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/"+llvm+".zip",llvm+".zip",
      "3a8a99a53ba23f48e8f9c41214e3170a97aeb1b0b7d9dd2eb4e2c514669a2797",tools,llvm+"/bin/clang++.exe")
# Upstream CI fixes the older release's metadata-receiver mutex deadlock.
# The artifact is optional for building. Its digest is from GitHub Actions.
if "--validators" in sys.argv and not os.environ.get("PARTIA_CLAP_VALIDATOR"):
    unzip("https://nightly.link/free-audio/clap-validator/actions/runs/47517698407/clap-validator-0.4.1-31-g1ca4c22-windows.zip","clap-ci.zip",
          "47f13a87dd1890732e3c7a304e41016c338e088af5301e233c86890dfa453530",tools/"validation","clap-validator.exe")
unzip("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg",
      "webview2.zip","5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa",deps/"webview2","build/native/include/WebView2.h")
if not (tools/"pip/cmake/data/bin/cmake.exe").exists() or not (tools/"pip/bin/ninja.exe").exists():
    pip=["uv","pip"] if shutil.which("uv") else [sys.executable,"-m","pip"]
    subprocess.run([*pip,"install","--target",str(tools/"pip"),"cmake==4.5.2","ninja==1.13.2"],check=True)

archives = """
free-audio/clap e0657772aac32bb40ab383d9bc2e342ee77aab6a 7e054f79b865752e217165485aa00adfed2b075bb8ec99bac82596d19cf46a3b clap
free-audio/clap-wrapper v0.18.0 24bae598b519129869c530f8e3222e0cc8363382379da0716d3c3b81a3f74216 clap-wrapper
steinbergmedia/vst3sdk 3cdf9ca5d1f5b1b21e0a86832aa4abe55607bd96 fbc6e6f713cd3644ab9440496a75ce714e2ad435dbdd38825fe8834f31456fb6 vst3sdk
steinbergmedia/vst3_base fcf9da0bd27a16f7f03773a3a39822f28f5c8477 3753d45a79b5e324c2843d74a18c8f1117fe0b1118fa9312658aecf6360ec603 vst3sdk/base
steinbergmedia/vst3_cmake 054c9143cbb8d47fc4694e473f2ee3b4d951a8f5 d8bddb3d87d66b5078e803d271ef82ba51bc74f941e0ca8256e7145950db409e vst3sdk/cmake
steinbergmedia/vst3_pluginterfaces 4f547e8e102b47de4a8b8aaf343c73b700786372 ee70777eebb8450fc04fae2a6dd452f723d12bfb8222af443b8c1f8a9259089a vst3sdk/pluginterfaces
steinbergmedia/vst3_public_sdk 586dc5e6c8012c3e4b01c79389375cbe96bdb1da 71319491b771068b8e2c5374c22830a339677e9d54c4cd33af4a0aa210e4c838 vst3sdk/public.sdk
nlohmann/json v3.12.0 4b92eb0c06d10683f7447ce9406cb97cd4b453be18d7279320f7b2f025c10187 json
richgel999/miniz 3.0.2 c4b4c25a4eb81883448ff8924e6dba95c800094a198dc9ce66a292ac2ef8e018 miniz
webview/webview 0.12.0 e2c8d0bed3fcd13e624074448b7d3b1d0b0d03546a15839f17ee0013f2cba1db webview
"""
for row in archives.strip().splitlines():
    repo,tag,checksum,folder=row.split()
    path=fetch(f"https://codeload.github.com/{repo}/tar.gz/{tag}", repo.split("/")[1]+".tar.gz",checksum)
    dest=deps/folder
    dest.mkdir(exist_ok=True,parents=True)
    stamp=dest/".partia-dep"
    if not stamp.exists() or stamp.read_text()!=checksum:
        subprocess.run(["tar","-xf",path.name,"-C",os.path.relpath(dest,dl),"--strip-components=1"],cwd=dl,check=True)
        stamp.write_text(checksum)
# 3.8.1 changed DEFINE_INTERFACES' argument to _iid. No ABI change.
vst=deps/"clap-wrapper/src/wrapasvst3.h"
original=vst.read_text(encoding="utf-8")
updated=original.replace("iidEqual(iid,", "iidEqual(_iid,")
if original!=updated:vst.write_text(updated,encoding="utf-8",newline="\n")
# The SDK's default Parameter exposes an identity transform. Reuse the same
# CLAP ranges for host display, automation conversion and readback.
def adapt(path,old,new,count=1):
    file=deps/"clap-wrapper/src/detail/vst3"/path
    src=file.read_text(encoding="utf8")
    if new in src:return
    if src.count(old)!=count:raise RuntimeError("Unexpected clap-wrapper source in "+path)
    file.write_text(src.replace(old,new),encoding="utf8",newline="\n")
adapt("parameter.h","  virtual ~Vst3Parameter();","""  virtual ~Vst3Parameter();
  double toPlain(double v) const override { return asClapValue(v); }
  double toNormalized(double v) const override { return asVst3Value(v); }""")
# Keep every sample offset in MIDI and parameter queues. The preset selector
# still uses its final point, since changing the preset is a main-thread action.
adapt("process.cpp","if (k->getPoint(nums - 1, offset, value) == kResultOk)",
      "for (int32 point = 0; point < nums; ++point) if (k->getPoint(point, offset, value) == kResultOk)",2)
# Some hosts do not echo a UI edit to the controller. Synchronize the
# controller on its main thread before handing the edited value to the host.
adapt("../../wrapasvst3.cpp","        performEdit(param->getInfo().id, param->asVst3Value(v));",
      """        param->setNormalized(param->asVst3Value(v));
        performEdit(param->getInfo().id, param->asVst3Value(v));""")
adapt("../../wrapasvst3.cpp",r'  fprintf(stderr, "\tAUDIO in: %d, out: %d\n", (int)numAudioInputs, (int)numAudioOutputs);',
      "  // No console IO during audio bus configuration.")
adapt("process.cpp","i.note_id == note->note_id)","i.note_id == note->note_id && i.key == note->key)")
# Only use webview's built-in loader (no sidecar search in the host working directory).
view=deps/"webview/core/include/webview/webview.h"
a=view.read_text(encoding="utf-8")
b=a.replace('native_library m_lib{L"WebView2Loader.dll"};', 'native_library m_lib{};')
b=b.replace("args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW);","args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);")
if a!=b:view.write_text(b,encoding="utf-8",newline="\n")
print("Native prerequisites ready in",work)
