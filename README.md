# Partia · 模块化加法合成器

**0.12.0 · Windows x64 VST3 / CLAP · 单文件浏览器版 · 中文界面** · [发布说明][release] · [MIT](./LICENSE)

在 A 端画出谐波，在 B 端导入一声金属敲击。Partia 会把手绘谐波和录音中提取的分音配对。按住琴键，转动 **Morph**，每对分音的频率和振幅都会连续变化。还可以把低频单独分组，让低音保持稳定，只改变高频的质感。

**[下载浏览器版][browser]** · **[下载 Windows 插件][windows]** · **[音色与试听包][examples]** · [6 秒试听（WAV）][chord-audio] · [使用指南](./docs/GUIDE.md)

![Partia 0.12 的组内节点。Chord Study 将分音源接入和弦化，再送往加法振荡器，右侧显示小七和弦的四个音程与 64 根分音。](./docs/chord-study.png)

**Chord Study** 将 16 根分音叠成小七和弦，右侧监视器里有 64 根分音。[听同一个 A2 的三种声音][chord-audio]，前两秒是原音，接着叠加小七和弦，最后吸附到 A 小七和弦。

## 第一次打开

| 你想怎么用 | 从这里开始 |
|---|---|
| 直接在电脑上弹 | 用桌面 Chrome 或 Edge 打开[单文件 HTML][browser]，点底部琴键即可发声。文件下载后可离线使用 |
| 在 DAW 里演奏 | 解压 [Windows x64 插件包][windows]。VST3 保留整个 `Partia.vst3` 文件夹，CLAP 使用 `Partia.clap`。在宿主中扫描并加载到乐器轨。[安装说明](./native/INSTALL.zh-CN.txt) |
| 复现上图 | 解压[示例包][examples]，点左上角的文件夹图标，载入 `Chord Study.partia`，进入「组内节点」并选中「和弦化」 |

**用默认音色 Glass Current 试听 Morph**

1. 点「音色设计」，按 <kbd>空格</kbd> 保持一个音，把中央的 Morph 从 A 拖到 B。
2. 在右侧频谱上拖动时间游标，听金属敲击的起音和余音。点「已冻结」让游标继续移动。
3. 再按 <kbd>空格</kbd> 松键，或按 <kbd>Esc</kbd> 全停。

按 <kbd>Ctrl</kbd> + <kbd>S</kbd> 保存可编辑的 `.partia` 音色，按 <kbd>Ctrl</kbd> + <kbd>O</kbd> 重新载入。点「导出 WAV」可渲染一个带尾音的音符。分享音色前请留意，文件会包含导入 B 区的音频片段。

## 从声音找功能

Partia 最多支持 512 个谐波槽和 32 根自由分音。分音组之间可以传递频谱，也可以逐根做 FM、PM、AM 或 RM 调制。

点左上角的音色名称，可选 [17 个工厂预设](./docs/GUIDE.md#预设速查)。[示例包][examples]另含 Chord Study、Cycle Saw、Amber Motion 和 Fold Atlas 四份音色。

| 想听的变化 | 试一试 | 详细操作 |
|---|---|---|
| 让分音落在固定音阶上 | 在 **Chord Study** 里切到「调性吸附」。换几个键，目标音仍是 C 五声大调的 C、D、E、G、A | [和弦化](./docs/GUIDE.md#和弦化) |
| 从随机跳变过渡到连续起伏 | 在 **Glass Current** 的「音色设计」里把主体组的 LFO 设为「随机」，将平滑度从 0% 推到 100% | [随机 LFO](./docs/GUIDE.md#随机-lfo) |
| 让高八度慢慢浮出来 | 在 **Twin Orbit** 的「组内节点」里找到两条包络，调长高八度那条的起音时间 | [组内节点](./docs/GUIDE.md#组内节点) |
| 听五种齐奏的拍频和宽度 | 选 **Wide Saw**，打开加法振荡器，切换分布，再点「逐层精调」 | [齐奏](./docs/GUIDE.md#齐奏) · [试听 WAV][unison-audio] |
| 让波形在演奏中变化 | 选 **Amber Motion**，看 LFO 扫过四帧波表。换到 **Fold Atlas**，对比烘焙后的 32 帧 | [波表](./docs/GUIDE.md#波表振荡器) · [试听 WAV][wave-audio] |
| 听哪些分音被扫掉 | 选 **Spectral Tide**，暂停分音 Phaser，调节偏移，再恢复扫描 | [分音 Phaser](./docs/GUIDE.md#分音-phaser) · [试听 WAV][fx-audio] |

[手绘与音频重合成](./docs/GUIDE.md#音色设计) · [跨组调制](./docs/GUIDE.md#蓝图与跨组调制) · [复音与多线程](./docs/GUIDE.md#复音与多线程) · [快捷键](./docs/GUIDE.md#快捷键) · [常见问题](./docs/GUIDE.md#常见问题)

## 兼容性

- 能读取 PTA4 至 PTA9 格式的 `.partia`。使用和弦化的音色需要 Partia 0.12 或更新版本。[音色兼容表](./docs/GUIDE.md#音色兼容性)
- Windows 插件未签名，编辑器需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。两种格式已在独立宿主中验证发声和状态恢复，实际 DAW、声卡和实体 MIDI 设备仍待验证。[验证记录](./docs/QA.md) · [下载校验值][checksums]

## 源码与复测

在 Windows x64 的 Git Bash 中进入项目根目录。建议使用 Node.js 26 和 npm 11。首次构建或锁文件更新后先安装依赖。

```bash
npm ci --ignore-scripts --no-fund --no-audit
npm run build
```

浏览器文件生成在 `dist/Partia.html`。构建 Windows 插件另需 Python 3.11+、uv 或 pip、curl 和 tar。执行 `npm run build:native`，首次构建会把编译工具和 SDK 放在项目的 `work/native/` 下，产物在 `dist/Windows-x64/`。

[代码地图](./docs/ARCHITECTURE.md) · [维护与发布](./docs/RELEASING.md) · [报告问题或建议功能](https://github.com/sinetune/Partia/issues/new/choose) · [已有讨论](https://github.com/sinetune/Partia/issues)

<details>
<summary>按改动选择复测命令</summary>

浏览器交互测试需要先运行 `npm run build`，通过 Playwright Core 调用本机的 Chrome 或 Edge。可用 `CHROME_PATH` 指定浏览器路径。插件测试需要先运行 `npm run build:native`。只改文档时，核对链接、示例和版本信息即可。

| 核心功能 | 浏览器与共享引擎 | Windows 插件 |
|---|---|---|
| 和弦化与调性吸附 | `npm run test:chord` | `npm run test:native:chord` |
| 随机 LFO | `npm run test:random-lfo` | `npm run test:native:chord` 同时检查平滑度和实时显示 |
| 波表与周期查表 | `npm run test:wavetable` | `npm run test:native:wavetable` |
| 齐奏 | `npm run test:unison` | `npm run test:native:unison` |
| 加载、按键与松键 | `npm run test:browser` | `npm run test:native:smoke` |

| 其他命令 | 用途 |
|---|---|
| `npm run check:version` | 检查项目、安装说明和 README 中的版本是否一致 |
| `npm run typecheck` | 检查 TypeScript 源码和测试 |
| `npm test` | 运行 DSP、音色读写、节点与路由等单元测试 |
| `npm run check` | 类型检查、单元测试、构建和 Chrome 操作回归 |
| `npm run verify` | 在 check 之后追加 Edge 回归和 Chrome 持续演奏 |
| `npm run test:morph` | 在 Chrome 和 Edge 保持 A4，测量单线程、2 与 4 个 Worker 下五个 Morph 位置的实际基频和回程 |
| `npm run test:poly` | Chrome 与 Edge 模拟 MIDI，单线程 73 音及并行 80、88 音，延音踏板、降低上限、全停与线程切换 |
| `npm run test:processors` | Phaser 和四种滤波与效果节点的频率、时间和调制断言，双浏览器插线、保存重开、回声导出及独立渲染对照 |
| `npm run test:compat` | 用 0.7 的 14 个参考音校验当前 PCM。可在 `--` 后追加本机旧音色文件路径 |
| `npm run test:stress:poly` | 48 音、四个 Worker 持续演奏并扫 Morph |
| `npm run test:stress:effects` | Echo Bloom 不限复音，四个 Worker 保持 80 音扫 Morph 一分钟并等待回声结束 |
| `npm run test:profile` | Node 下固定八音渲染基准 |
| `npm run test:stress:grid` | Twin Orbit 持续演奏、改变移调并反复插拔 PM 线 |
| `npm run test:layout` | 对当前 dist 在多个视口检查蓝图边界并截图，写入 qa/ |
| `npm run test:timbre` | 由 DSP 直接渲染每个预设的测试音，写入 qa/ |

测试脚本见 [tests/](./tests) 和 [native/tests/](./native/tests)。运行双浏览器检查时，保留各自的可执行路径。想了解过往结果，可查阅[波表与周期查表记录](./docs/verification-011.txt)和[各版本的验证范围](./docs/QA.md)。

</details>

<details>
<summary>源码目录、工具链与发布方式</summary>

| 目录 | 内容 |
|---|---|
| [src/dsp/](./src/dsp) | 分音模型、音频分析、路由编译、振荡器、离线渲染与音色格式 |
| [src/ui/](./src/ui) | 界面、演奏交互和撤销记录 |
| [src/platform/](./src/platform) | Web Audio、后台任务、文件读写与插件通信 |
| [native/](./native) | C++20 渲染引擎、宿主接口、WebView2 容器和打包脚本 |
| [scripts/](./scripts) | 单文件构建、版本检查和发布打包 |
| [docs/](./docs) | 使用指南、示例、验证记录和[早期设计稿](./docs/PLAN-v0.4.md) |

原生构建默认从 `C:/Program Files/Git/bin/bash.exe` 启动 Git Bash，其他路径可用 `PARTIA_GIT_BASH` 指定。构建依赖放在 `work/native/`，本机测试输出放在 `qa/`。编译插件不会重写浏览器单文件。

[发布工作流](./.github/workflows/release.yml) 在推送以 `v` 开头的版本标签时运行，负责检查版本、测试、编译并发布。日常推送 `main` 只更新源码。[正式下载](https://github.com/sinetune/Partia/releases/latest)包含 SHA-256 校验文件。

</details>

Partia 源码采用 [MIT 许可](./LICENSE)。第三方组件保留各自的许可，详见插件包中的 `THIRD_PARTY.txt` 或界面帮助里的「开源许可」。

[browser]: https://github.com/sinetune/Partia/releases/download/v0.12.0/Partia-0.12.0.html
[windows]: https://github.com/sinetune/Partia/releases/download/v0.12.0/Partia-0.12.0-Windows-x64.zip
[examples]: https://github.com/sinetune/Partia/releases/download/v0.12.0/Partia-0.12.0-Examples.zip
[checksums]: https://github.com/sinetune/Partia/releases/download/v0.12.0/SHA256SUMS.txt
[release]: https://github.com/sinetune/Partia/releases/tag/v0.12.0
[chord-audio]: https://raw.githubusercontent.com/sinetune/Partia/v0.12.0/docs/chord-study.wav
[wave-audio]: https://raw.githubusercontent.com/sinetune/Partia/v0.12.0/docs/wavetable-011.wav
[unison-audio]: https://raw.githubusercontent.com/sinetune/Partia/v0.12.0/docs/unison-010.wav
[fx-audio]: https://raw.githubusercontent.com/sinetune/Partia/v0.12.0/docs/processors.wav
