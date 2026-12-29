import fs from 'node:fs'

const read = file => fs.readFileSync(file, 'utf8')
const match = (file, pattern, label) => {
  const value = read(file).match(pattern)?.[1]
  if (!value) throw new Error(`Cannot find ${label} in ${file}`)
  return value
}

const version = JSON.parse(read('package.json')).version
const lock = JSON.parse(read('package-lock.json'))
const found = [
  ['package.json', version],
  ['package-lock.json', lock.version],
  ['package-lock.json packages[""]', lock.packages?.['']?.version],
  ['native/CMakeLists.txt', match('native/CMakeLists.txt', /project\(Partia VERSION ([^\s]+) LANGUAGES/, 'project version')],
  ['native/src/plugin.cpp', match('native/src/plugin.cpp', /"",\s*"([^"]+)",\s*"Modular additive/, 'CLAP version')],
  ['native/INSTALL.zh-CN.txt', match('native/INSTALL.zh-CN.txt', /^Partia ([^\s]+) · Windows x64 · VST3 \/ CLAP/, 'install version')],
  ['README.md', match('README.md', /\*\*([^\s]+) · Windows x64 VST3 \/ CLAP/, 'README version')],
]
const bad = found.filter(([, value]) => value !== version)
if (bad.length) {
  for (const [label, value] of bad) console.error(`${label}: ${value ?? '(missing)'} != ${version}`)
  process.exit(1)
}

const tag = process.argv[2]
if (tag && tag !== `v${version}`) {
  console.error(`Tag ${tag} does not match v${version} from package.json`)
  process.exit(1)
}
console.log(`${tag ? tag + ': ' : ''}version ${version} is consistent in ${found.length} files`)
