# Partia 0.12 代码地图

## 0.12 和弦化与随机 LFO

- `src/dsp/chord.ts` 按音程复制分音或按固定主音和音阶吸附。前者在 `grid.ts` 按拓扑展开行数，后者保留输入行数。每层保留原分音编号。叠加与 Unison 的状态在 `cells.ts` 和 `engine.ts` 中分别维护。原生入口为 `native/src/graph.cpp` 与 `engine.cpp`。
- `src/ui/chord-controls.tsx` 保存主音和相对音级，默认 C 五声大调。和弦化使用 PTA9，`file.ts` 在读取早期随键吸附的文件时按参考键固定原音级。
- `src/dsp/random.ts` 按随机种子和周期索引取值。LFO 平滑度控制周期尾部向下一个值过渡的比例。引擎把种子与当前周期传给 `src/ui/curve.tsx`，使预览与实时调制共用取值方式。

## 0.11 周期与波表

- `src/dsp/cycles.ts` 检查输入图和频率比例。在最多 512 阶内寻找共同基频，只容许浮点舍入误差。将振幅与初相位写入复数频谱，使用现有 fourier-transform 逆变换生成分级周期表。波形相同的层共享行。各层按键频率单独选取不超过内部采样率 0.43 倍的谐波前缀。剩余分音继续原抗混叠与渲染路径。
- 当所有层完全覆盖时，振荡器只按层推进，公共振幅平滑与相位由音符时间推得。监视器只需第一层。发生移调、Morph 变化或图更新时，按原表的信息恢复每一根的频率、相位、幅度和左右增益。已切回直接计算的琴键在下次触发前保留原路径。没有加法振荡器缓存标记的历史音色保持原行为。
- `Unit.kind` 的 `tone` 保留旧 ID，现显示为波表振荡器。空参数或纯正弦无 Warp 走旧内核。`Unit.wave` 存储源、帧位置、两种 Warp 和可选的单声道源表。`src/dsp/wave-file.ts` 借助 wavefile 在原采样网格上读取 WAV，最多 256 帧。非 2048 点的二次幂帧以 FFT 重采样，其他单周期做周期插值。
- `wave-build.ts` 编译 2048 点周期，按频谱变形、波形 Warp 的顺序处理。静态波形 Warp 用四倍长度处理后截除带外分量。可烘焙单帧、全表或 32 帧扫描，再作为新的自定义源表。烘焙不写入控制信号，原输入线保留。旋钮和手绘编辑由 `src/ui/wave-controls.tsx` 提交到 Studio 的撤销栈。
- 每个已处理周期包含 11 个带限层，共 6336 个 float32 点。帧位置有控制线时保留整表，否则只编译选定的插值帧。频谱量有控制线时预先建立 3–33 档，按表长控制开销。实时在相邻帧、相邻深度与安全频带之间插值。波形 Warp 有控制线时按采样改变读取相位或波形值，并按层隔直流。两端插值和相位变换分别见 `wave-read.ts`、`native/src/wavetable.hpp`。缓存准备和重新编译由编辑线程承担，大表或频繁编辑仍会增加开销。
- PTA9 保存编辑数据，不保存渲染缓存。宿主仍用 PAN1 包装，波表图格式为 2，保留格式 1 的读取能力。`plugin-wire.ts` 的 TableUploads 只在连续界面消息中复用上一份已传输的表。原生端在提交前还原引用，宿主状态自包含。变更波表布局时同步更新 `native/src/model.hpp`、`graph.cpp` 的尺寸和索引检查。

## Windows x64 插件

浏览器和插件都使用原有的 Preact 双层蓝图、音色模型、分析、配对、图编译和预设库。Windows 端将同一份 C++20 渲染器和编辑器资源分别链接进 CLAP 与 VST3。宿主播放不需要 Node、浏览器服务或独立的 CLAP 文件。原生渲染器按 TypeScript 引擎移植，两种语言的渲染代码需要同步维护。

| 入口 | 职责 |
|---|---|
| `native/build.sh`、`prepare.py`、`CMakeLists.txt`、`package.py` | 准备工程内的锁定依赖、编译、打包。准备脚本内含适配层的可复现修正。修改 `work/native/deps` 内的副本不能代替修改脚本 |
| `scripts/build.mjs --plugin`、`native/assets.ts` | 内嵌界面、许可与 17 份预设。构建时生成稳定 ID。每份预设含完整分音、接线与 B 分析结果。普通构建不生成音频对照文件 |
| `src/dsp/plugin-wire.ts` | 调用原有 `compile`，导出拓扑顺序、稳定槽位、继承关系、控制源、稀疏矩阵或共享和与有符号修正。原生端无需浏览器 WASM 实例 |
| `native/src/model.hpp`、`graph.cpp` | 读取并检查尺寸、索引、数值范围、输入顺序和采样数据。宿主状态用 PAN1、解压长度与 zlib JSON，含原始 patch、编译数据、B 片段与轨迹。当前读取限制约 128 MiB |
| `native/src/engine.cpp`、`effects.hpp` | 声部池、时钟、分音、跨组调制、振荡器、残差、逐音符效果、1× / 2× / 4× 过采样、抽取与主限幅 |
| `native/src/plugin.cpp`、`plugin.hpp` | CLAP 入口、MIDI 和原生音符事件、按块内偏移分段运行、预设发现、状态、参数和线程间传递。VST3 适配层将宿主事件和状态映射到同一入口 |
| `native/src/editor.cpp`、`src/platform/plugin-audio.ts` | Win32 子窗口内嵌 WebView2，双向传输 UI 修改、按键、试听、参数、表头及选中节点快照。界面里的 WAV 导出继续使用原来的离线 Worker |

### 状态与实时边界

- 宿主状态包含原始编辑信息和准备好的播放数据。编辑器打开时从宿主恢复。跨格式的用户音色走 `src/dsp/file.ts` 的 PTA4 至 PTA9。PAN1 是内部工程状态，不能改扩展名冒充 `.partia`。不保存正在发声的音符和尾音。
- 状态解压、图解析和声部预热在音频回调外完成。完整图通过原子指针交换，旧对象交回主线程释放。相同节点和分音 ID 用于迁移，活跃时约 7 ms 交叉淡化。采样率由宿主提供。单个原生实例没有 Web Worker 预缓冲。
- 复音只受用户指定值控制，0 为不限。启动按配置和估算内存预热部分声部，预热量不会拦截新音。超出预热量会动态分配。大量声部、复杂图切换与延迟线迁移仍可能造成音频回调抖动，尚未达到严格的实时无分配保证。
- `org.partia.synth` 是 CLAP ID。宿主参数 ID 1001 至 1006 顺序为 Morph、Macro、Output、Position、Playback Speed、Noise。范围依次为 0–1、0–1、−96 至 +12 dB、0–1、−4 至 +4、0–2。VST3 使用归一化参数，适配层保留同一块中的多个事件点。改动参数时同时检查 `model.hpp`、`plugin-wire.ts` 和状态兼容性。
- `native/prepare.py` 固定 [CLAP](https://github.com/free-audio/clap)、[clap-wrapper](https://github.com/free-audio/clap-wrapper)、[Steinberg VST3 SDK](https://github.com/steinbergmedia/vst3sdk)、webview、WebView2 SDK、miniz 和 nlohmann/json。适配内容包括 IID 宏、参数归一化、逐点事件传递、主线程回读和音符追踪。WebView2 使用内置加载路径，禁用剪贴板读取授权。详情和许可随构建写入插件包的 `THIRD_PARTY.txt`。

## 浏览器与共享工程

这份说明描述实际原型。产品目标和旧版音频实验另见 [PLAN-v0.4.md](./PLAN-v0.4.md)。

## 最短阅读路径

| 要修改什么 | 优先看哪里 |
|---|---|
| 频谱、分音组、调制规则的字段 | `src/dsp/model.ts`，读写校验在 `src/dsp/file.ts` |
| 音频分析、相位、配对或瞬态 | `src/dsp/analysis.ts`、`noise.ts`、`math.ts`、`engine.ts` |
| 手绘和时间游标、包络、LFO | `src/ui/editor.tsx` 与 `src/ui/studio.ts` |
| 多线程复音与缓冲 | `src/platform/audio.ts`、`audio-worklet.ts`、`parallel.ts`、`voice-worker.ts`、`visual.ts` |
| 非等距曲线与随机 | `src/ui/curve.tsx`、`src/dsp/math.ts`、`model.ts`、`src/ui/editor.tsx` |
| 齐奏与声部预算 | `src/dsp/grid.ts`、`cells.ts`、`engine.ts`、`graph.ts`、`src/dsp/unison.ts`、`src/ui/unison-controls.tsx` |
| 组内节点、连线与编译 | `src/dsp/grid.ts`、`src/dsp/graph.ts`、`src/dsp/file.ts` |
| 单声部处理、节点状态 | `src/dsp/engine.ts`、`src/dsp/cells.ts` |
| 分音 Phaser 与四个音频模块 | `src/dsp/processors.ts` 定义参数及分音掩模，`effects.ts` 实现滤波和延迟线，`cells.ts` 汇总输入，`src/ui/processor-controls.tsx` 负责交互和预览 |
| 组内画布、节点库、监视器 | `src/ui/grid-editor.tsx`、`grid-layout.ts`、`grid-controls.tsx`、`grid.css` |
| 总蓝图、端口、节点与布局 | `src/ui/blueprint.tsx`、`patchbay.ts`、`inspector.tsx`、`blueprint.css` |
| 模块、连线、矩阵 | `src/ui/workbench.tsx`、`src/dsp/graph.ts`、`router.ts`、`matrix.wat` |
| 预设和内置 PCM | `src/dsp/presets.ts`、`grid-presets.ts`、`material.ts` |
| 键盘、快捷键、监测与性能提示 | `src/ui/shell.tsx`、`src/ui/studio.ts`、`src/platform/audio-worklet.ts` |
| 导入、保存、导出 | `src/ui/dialogs.tsx`、`src/platform/audio.ts`、`worker.ts`、`src/dsp/offline.ts` |
| 布局、配色、旋钮 | `src/ui/controls.tsx`、`ui.css`、`workbench.css`、`responsive.css` |

## 接口与线程

1. **主线程。** `app.tsx` 组合两层蓝图、精细编辑页与全局控制。`Studio` 保存 Patch、音频素材、分析结果、当前组和操作历史。普通编辑由 Immer 产生不可变快照，校验后在下一次动画帧调用 `compile`。实时线程不依赖 Preact。
2. **分析 Worker。** `JobQueue` 传送解码后的单声道 PCM 和分音设置。`analyze` 提取时变轨迹与残差频带，`pair` 匹配 A 的稳定槽位，形成 Bank。任务标识排除过时结果。缓存只在本地保留少量分析模型。
3. **实时。** `BrowserAudio` 在用户交互后创建 AudioContext 和 AudioWorkletNode。`PartiaProcessor` 收到编译结果后维护 `Engine`。按键使用独立 ID 配对 Note On 和 Note Off。`Engine.render(left,right)` 接受浮点输出缓冲，内部最多按 128 帧分段。UI 只接收约 24 Hz 的表头和振荡器状态。
4. **离线。** `renderOffline` 在 Worker 内使用同一个 `Engine` 和固定起音力度 0.86。旧图延续原包络时长，带有可听效果尾音的图按实际声部状态延长输出。`wavefile` 打包立体声 WAV。实时首个振荡相位、LFO 时钟和输入力度与离线设置可能有差异。
5. **打包。** `scripts/build.mjs` 分别编译主线程、分析 Worker、声部 Worker、音频线程。WABT 将 WAT 编译为嵌入的 WASM，字体和许可也随包分发。直接打开 `file:` 时 Chrome 曾拒绝 `blob:null` 的 AudioWorklet 脚本，因此该模块使用内嵌 data URL。普通分析 Worker 仍用 Blob。

## 0.10 齐奏与渲染

1. `Unit.unison` 的四个原有字段保持不变。可选的 `mode`、`hz`、`seed` 和 `voices` 描述分布、Hz 量程、随机种子和按层保存的绝对覆盖值。1 层时始终返回原始单层，减少层数不删除隐藏值。旧音色缺省为 Classic。仅含扩展齐奏的音色使用 PTA8，带波表参数或周期查表的音色使用 PTA9。
2. `src/dsp/unison.ts` 的 `distribute` 生成每层的音高、声像、相位、增益与分散量。Classic 沿用旧槽位相位公式。Uniform 使用交错声像和等距相位。Random 对每层在对应音高区间内取样。Blurred 将 70% 音高范围用于层间分布，另 30% 按种子、层序号和稳定分音 ID 产生偏差。Hz 在音高处理后、抗混叠衰减之前平移各根频率，不激活无效频率。固定音高或相位时停止该层对应分散。单位波形调制仍按层数平均。
3. 浏览器由 `graph.ts` 在编译时调用 `prepareUnison`。每个振荡器共享只读倍率、相位偏移和基础声像表。实际振荡状态留在每个音符的 Cell。插件通道仅传输最多八层的紧凑参数，`native/src/graph.cpp` 在音频线程外展开，并兼容 0.9 的 PAN1。插件界面重用已编译的稀疏图。宿主改变六个自动化参数时可复用拓扑和齐奏表。
4. 固定频率、固定声像、无需逐分音发送或音频速率输入的分音，可以用 `s(t+k) = 2 cos(kω) s(t) − s(t−k)` 同时推进多个采样。每块从原相位重新起算，双精度计算并保留分音累加顺序。Windows x64 在 `native/src/oscillator.hpp` 根据处理器和块长选择 AVX、SSE2 或标量。浏览器复用 `matrix.wat` 中的 WASM SIMD，每份图使用一个独立的立体声临时缓冲，与矩阵内存隔离。移动音高、声像、音频速率路由、不规则短块及不支持 SIMD 的环境按条件回到原路径。
5. 相关验证见 `tests/unison.test.ts`、`tests/unison.mjs`、`native/tests/unison.ts`。运行 `node_modules/.bin/tsx tests/unison-demo.ts` 可重新生成 18 秒单音试听和单独的 Five Voices 示例。原有 17 个预设保持不变。

## 合成与调度

- **渲染内核**　稳定频率且不需要逐分音输出、音频速率调制时，按块用正弦递推。每次由相位重建起点，频率变化时回到查表插值。带音频速率连接的振荡器继续逐采样处理。频率平滑常数提前计算。
- **齐奏**　加法与波表振荡器可设 1–8 层，每层独立保存相位、频率、振幅与左右增益。Classic 按层对称分布音高与声像，接近同相同频时按相关程度补偿增益。逐分音矩阵仍按原 ID 工作，调制信号累加各层，单位波形取平均。改变层数更新签名，保留匹配的振荡器状态。分音监视器显示第一层，声部预算按全部层计算。
- **调度模式**　默认由 AudioWorklet 直接渲染。可选 2 或 4 个 Dedicated Worker。用 MessageChannel 将声部 Worker 直接连接到 AudioWorklet。每个音符固定分配到当前活跃音符最少的线程，直到尾音结束。事件和音色更新按端口顺序投递。每批每线程 384 帧立体声，转移 ArrayBuffer 所有权并复用，汇总后只做一次软限幅。3–12 批预缓冲，默认 6 批。线程与缓冲不写入音色，切换时须无活跃音符。全停提升批次编号，过期帧不会混入下一次演奏。
- **声部所有权**　`Patch.voices` 和编译后的 `Plan.voices` 使用相同约定。0 表示不限，其余为正安全整数。单线程由 `Engine.noteOn` 执行用户上限。并行只由 `ParallelMixer.owners` 按全局归属计数，各 Worker 的本地计划不限。降低上限立即更新图，已有音符及释放中的声部保持，直到低于上限才允许新按键。并行按预渲染队列的进度回收所有权，表头显示实际播放批次的计数。
- **声部池**　`GraphRenderer.acquire` 优先复用空槽，否则为实际按下的音分配一个新声部。结构改变时按旧图的活跃声部逐个迁移，保留交叉淡化。最后一个尾音结束后，按每引擎约 2 MiB 缓存量回收空闲声部，至少可复用一槽。该缓存量不参与接收新音的判断。全停清空声部池、交叉淡化和降采样历史。
- **负载提示**　工作线程平均负载按最忙线程上报，主输出端有独立的欠载计数。回调不阻塞等待，缺块时短暂淡出，恢复时淡入。超时提示用户调整缓冲或复音。只有实际启动或运行错误触发单线程回退。单个音符始终由一个线程独立处理。
- **曲线**　LFO.points 仍存纵坐标，positions 为可选归一化严格递增时间轴，bends 为可选逐段弯曲量。缺省时使用旧文件的等间距、线性插值。手绘自由分音的 anchor 保留频偏参考点，避免把自由分音 ID 当作频率倍率。
- **保存**　新节点的参数保存在 `Unit.fx`，其 `kind` 必须和节点类型相同。文件校验使用 Valibot 按类型区分模式、数值区间和布尔设置。未使用扩展齐奏时，使用任意 0.8 新节点、复音不限或大于 64 时写入 PTA7，也会拒绝将这些设置伪装为旧格式的文件。其余按原规则选择 PTA6、PTA5 或 PTA4。各文件的公共 JSON 仍为 schema 4。

`tests/morph-live.mjs` 从乐器的主输出 AnalyserNode 读取 2048 帧，线性插值估算正向过零时刻。它只对 Morph Check 的单正弦校准音测频。音频线程上报的 Morph 值用来确认参数已送达，不作为音高测量结果。

## 组内节点的执行

1. **从音色到有向图**　Group.grid 缺省时，`initialGrid` 按旧音色生成分音源、原算子、包络、LFO、加法振荡器、残差、接收和组输出。显式图采用相同编译器。组内分音算子的数值和旁通状态仍存于 g.ops，按 ID 关联。首个包络和 LFO 复用 g.env、g.lfo 字段。独立副本有自己的参数与时钟。
2. **编译**　`compileGrid` 校验端口类型、数量与回路，再生成拓扑有序的 steps。控制节点排在信号处理之前。输入已转换为源索引与有符号深度。source、各分音处理器和振荡器按组内稳定槽位运行。图的连接和节点身份进入 Plan.signature，坐标与调节值不进入。更新签名时按节点 ID 和分音 ID 迁移振荡相位及包络、LFO 状态。
3. **语音与音频速率**　每个 Voice 的每个 LayerState 拥有独立的 Cell 数组。控制边界计算曲线和分音参数，振荡器逐样本插值。组内 FM、PM、AM、RM 对发送音频取左右平均，逐样本作用于接收振荡器。跨组矩阵仍可指定每根分音的权重。立体声混音、声像、VCA、低通和饱和按接线在声部内执行。振荡器未接振幅时默认按键门控制，后级接包络 VCA 时保留载波至释放结束。
4. **组间边界**　组输出的音频端求和，分音端供上游继承关系使用，调制发送端选择加法振荡器的逐分音信号，默认第一颗。接收节点读取组间音频输入。控制线可以通过 controlUnit 指向具体 env 或 lfo。组内禁止回路，组间仍由 ordered 检查。
5. **文件与历史**　坐标保存在 Unit.x/y。移动及整理通过 Studio.placeNodes 和 WeakMap 跟踪纯布局变动，撤销时无需重新发给音频线程。删除节点同步删除相关线，复制多个节点同步改写副本之间的输入和处理器参数。画布先绘制长连接，短连接优先响应指针，音频求和顺序沿用原数组。
6. **测量**　选中节点时 BrowserAudio.observe 仅订阅一个组和节点。AudioWorklet 在约 24 Hz 的表头回报中附带最新声部的音频块、分音幅度或控制值。分音 Phaser、SVF 和 EQ 的卡片另外读取 `Cell.settings` 中已应用调制的参数。监视器不会在 DSP 图中插入连线。实时短按的最低 24 ms 由 Voice 实际渲染时间保证，离线和紧急全停不等待这个下限。

## 分音 Phaser

这是组内绿色分音节点，和旧单参数算子共同计入每组 24 个分音处理器。复制输入的频率、初相位、幅度、声像、增益和 B 帧信息后，`sweep` 只更改幅度。宽度、偏移、扫描速度、间距和干湿比各自接受多条控制线，先按深度求和。调制作用于整张扫描掩模。旧 Moving Notches 仍按各分音不同的 LFO 相位工作。

- 谐波坐标为 `id - 1`。自由分音没有谐波编号，保持输入幅度。Hz 坐标为该节点入口的频率，八度坐标为 `log2(f / 440)`。后两者包含自由分音，频率非正时跳过。
- 以周为相位单位。每个声部、每颗 Phaser 的 `Cell.clock` 累积有符号速度与实际块时长的乘积，按一周取模。速度上限为 ±20 周/秒。反向在调制求和后应用，暂停时速度置零。偏移独立叠加，旁通保持时钟推进，重触发从零开始。
- 各标尺独立保存间距。设 `x` 为坐标除以当前间距再减去扫描相位与偏移，`d` 为到最近整数的距离。宽度为 `w` 时，`d ≥ w/2` 保持原幅度，否则乘以 `1 − wet × (1 + cos(2πd/w)) / 2`。间距调制以八度为单位，正一翻倍。

## 滤波、延迟线与尾音

四个橙色音频模块均位于声部内。进入组输出后仍可经跨组音频发送进入另一个组。所有声部求和后的主输出仅保留原有处理。包络、LFO、滤波状态与延迟历史在不同琴键之间相互独立。

- **滤波与均衡**　`FilterState` 保留左右声道各两个积分器。采用梯形积分状态变量滤波器，对预扭曲频率、阻尼和混合权重在块内逐采样插值。低通、高通、归一化带通和陷波共用状态。钟形与两种搁架模式调整同一组系数。卡片按相同系数计算小信号响应。推导参考 [Andrew Simper 的状态变量滤波器论文](https://cytomic.com/files/dsp/SvfLinearTrapOptimised2.pdf)。
- **合唱与延迟**　`TimeState` 在首次处理时才为当前声部分配立体声环形缓冲。长度按内部采样率计算，合唱预留 23 ms，延迟预留 1 秒，均含插值所需的额外采样。合唱在 12 ms 基准两侧扫描，延迟读头用 18 ms 时间常数平滑，反馈低通只处理回授路径。乒乓模式首个重复位于左声道。反馈上限 0.84，环路写入有限幅。
- **状态迁移**　同 ID、同类型节点继承时钟、滤波积分器、读写位置及回声历史。旧图和新图在交叉淡化中各自写入独立缓冲。过采样改变时按旧样本的实际时间重新插值，保持回声间隔。旁通或声部重用时清空音频效果状态。
- **释放**　编译器沿组输出的非零音频线反向标记可能保留尾音的节点。释放期结束后停止给效果链输入新的振荡器和残差信号。滤波状态和延迟线写入按线性幅度 `1e-5` 判断是否仍须保留。静态延迟按当前时间等待，时间端接线时等待完整缓冲周期，避免把两次回声之间的静音当作尾音结束。实时和离线共用这一条件，离线按需扩展数组。强反馈和多颗延迟串联会明显增加导出时长与内存。

确定性测试见 `tests/processors.test.ts`、`tests/load.test.ts`。后者向真实调度类注入合成负载，判断高负载时是否仍接收新按键。浏览器验证见 `tests/processors.mjs`、`tests/poly.mjs`。

## 蓝图与音色

- `blocks` 以运算依赖分列，手动布局按稳定键覆盖坐标。坐标只记录在可选 `Patch.layout`，不驱动运算顺序。视口变换和拖动预览属于组件状态，松开才调用 `Studio.place` 写入历史。仅布局的撤销和重做不重建 Bank 或下发 DSP 方案。
- `cables` 将每组的 source、output 和显式 Route 投影为可视连线。绿线单输入，默认来自 A/B。紫线可指定某一模块 ID。蓝线默认 PM，可改 FM、AM 或 RM。橙线既包括跨组发送也包括主输出。删除继承会恢复 A/B，删除直达只关闭 output。既有路由的矩阵和权重仍由原编辑页管理。
- `wire / grow / cut / insert / duplicate` 通过 Studio.mutate 的单次 Immer 事务更新音色，由 validate 和 ordered 拒绝非法依赖。跨组移入模块时按目标组和模块 ID 一起匹配控制线。复制一组节点会重新映射内部来源、调制深度引用，保留来自外部的输入，不复制通往外部的发送。
- `tests/patchbay.test.ts` 测试数据变换和 PCM 等价性，可以追加路径检查旧文件。两种浏览器均执行 `tests/blueprint.mjs`。当前使用已有的 Preact、Immer、Lucide 和 SVG，沿用单文件离线构建。

## 分音与配对

- A 中编号 1–512 为谐波来源，513–544 为自由分音。频率存相对参考键的倍数，改变频率不改 ID。改变总分音数量会重建部分槽位，涉及缩减和恢复时要验证路由。
- B 分析使用 `@audio/sinusoidal-track` 与 `@audio/sinusoidal-residual`。48 kHz 采用 4096 点主窗和 256 点步长，短窗估计 9 段残差能量。首尾补零，排除非有限值，降低边缘峰值。噪声层为分带噪声重建。
- 配对按轨迹能量排序，为完整的存续区间选频率接近的槽位，允许错时复用。横跨同一音符的帧不会每次按响度重新排序。槽位不足时会丢失部分候选轨迹，重新分析也可能改变对应关系。B 不保留原始逐采样相位。
- 匹配的频率走几何插值，振幅按功率插值后开方。A 和 B 都有能量时，440→550 Hz 的 50% 位置约为 491.935 Hz。没有配对的分音在自身频率渐入或渐出。
- 全局 Morph 加主 LFO 后再应用组内控制；固定组可保留低音。冻结停住时间位置，振荡器相位继续推进。组间传递的分音与原始音频是不同的取点。

## 路由、负载和演奏

- `ordered` 对分音继承、音频、音频速率调制和包络跟随依赖排序，拒绝有环连接。组层顺序与运算依赖解耦。每组可有一个分音输入和多条调制、音频输入。
- 共享输入可以独立发声。控制台 M 影响直达输出，组开关会停用发送。拆组时 `rankIds` 保留原有的逐分音 LFO 相位次序。
- `matrixFor` 根据编号或槽位生成每行权重。共享先混一次，手改项存相对底图的差值。普通连接走稀疏表，大型高密度矩阵可进入分块 SIMD。若不支持 SIMD，编译器保留 JS 路径。深度单位分别为线性 FM 的 Hz、PM 的 rad、AM 的比例和 RM 的干湿比。
- `GraphRenderer` 保存每个音符的组状态。一般参数变化更新现有图，结构变化迁移相同分音 ID 的状态并做约 7 ms 交叉淡化。过采样按固定倍率计算并低通降采样，最终有软限幅。
- 实时成本采用启发式预算，60% 起提醒。预估值、最忙线程占用和内存估计均不影响新音准入或图更新。设备资源不足时仍可能出现欠载、爆音或内存耗尽。
- `.partia` 文件以 PTA4 至 PTA9 之一和长度开头，zlib 内含 JSON 头和所选片段的单声道 float32 PCM。打开后重新分析，未保存浏览器对象、缓存或完整原始长文件。修改 schema 时同步更新校验、预设、回归和迁移策略。

## 依赖决策

目前核心直接使用 TypeScript 和内嵌 WASM，保持独立于浏览器设备。预研的 Csound adsynt2 有控制速率的频率和振幅表，无法直接提供这里需要的每根分音逐采样信号。Csound 仅用于早期独立试听。分析、测试素材、FFT、文件压缩、WAV、状态与 UI 复用了开源库，名称和固定版本见 `package.json`、`package-lock.json` 和构建生成的 `THIRD_PARTY.txt`。
