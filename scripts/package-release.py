"""Stage versioned GitHub Release assets after both builds have succeeded."""
from pathlib import Path
import hashlib
import json
import shutil
import zipfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
dist = root / "dist"
out = dist / "release"

plugin = dist / f"Partia-{version}-Windows-x64.zip"
browser = dist / "Partia.html"
for required in (plugin, browser):
    if not required.is_file():
        raise SystemExit(f"Missing build output: {required.relative_to(root)}")

if out.exists():
    shutil.rmtree(out)
out.mkdir(parents=True)

shutil.copyfile(plugin, out / plugin.name)
shutil.copyfile(browser, out / f"Partia-{version}.html")

examples = [
    ("Chord Study.partia", "Chord Study.partia"),
    ("chord-study.wav", "chord-study.wav"),
    ("Amber Motion.partia", "Amber Motion.partia"),
    ("Cycle Saw.partia", "Cycle Saw.partia"),
    ("Fold Atlas.partia", "Fold Atlas.partia"),
    ("Fold Atlas.wav", "Fold Atlas.wav"),
    ("wavetable-011.wav", "wavetable-011.wav"),
    ("wavetable-editor.png", "wavetable-editor.png"),
]
examples_zip = out / f"Partia-{version}-Examples.zip"
readme = (root / "docs" / "EXAMPLES.zh-CN.txt").read_text(encoding="utf-8").replace(
    "{{VERSION}}", version
)
with zipfile.ZipFile(examples_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for name in examples:
        source = root / "docs" / name[0]
        if not source.is_file():
            raise SystemExit(f"Missing example: docs/{name[0]}")
        archive.write(source, f"Partia Examples/{name[1]}")
    archive.writestr("Partia Examples/请先阅读.txt", readme.encode("utf-8"))

assets = sorted(path for path in out.iterdir() if path.is_file())
checksums = [
    f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}" for path in assets
]
(out / "SHA256SUMS.txt").write_text("\n".join(checksums) + "\n", encoding="utf-8", newline="\n")

for path in sorted(out.iterdir()):
    print(f"{path.name}  {path.stat().st_size} bytes")
