# Partia 维护与发布指南

平时只想改功能、听效果，做到「日常开发」就够了。推送 `main` 会更新公开源码。推送以 `v` 开头的标签才会启动[发布工作流](../.github/workflows/release.yml)，同时构建浏览器版、VST3 和 CLAP。

| 想做什么 | 在 GitHub 打开哪里 |
|---|---|
| 看最新代码或某次修改 | [Code](https://github.com/sinetune/Partia) · [提交记录](https://github.com/sinetune/Partia/commits/main/) |
| 收集使用反馈、跟踪功能请求 | [Issues](https://github.com/sinetune/Partia/issues) · [新建反馈](https://github.com/sinetune/Partia/issues/new/choose) |
| 审阅别人提交的修改 | [Pull requests](https://github.com/sinetune/Partia/pulls) |
| 看打包进度和失败日志 | [Actions](https://github.com/sinetune/Partia/actions/workflows/release.yml) |
| 下载已经发布的版本 | [Releases](https://github.com/sinetune/Partia/releases) |

## 日常开发

以下命令在项目根目录的 Git Bash 运行。只需在新电脑上首次下载时执行 `git clone https://github.com/sinetune/Partia.git`。已有项目直接使用原目录。

### 1. 开工前检查

```bash
git status -sb
git fetch origin
git status -sb
```

- `main` 是本地主要分支，`origin/main` 是上一次获取的远端状态。
- 看到 `behind` 时，先检查是否有未保存的改动。工作区干净且只有远端领先时，可用 `git pull --ff-only origin main` 更新。
- 看到 `ahead` 表示本地有提交尚未推送。若两边都有新提交，用 `git log --oneline --left-right HEAD...origin/main` 看差异，先保留双方改动再处理分歧。不要用强制推送覆盖他人的工作。
- 列表中的 `M` 是改过的文件，`??` 是新增且尚未加入 Git 的文件。

### 2. 改完后在本机试用

首次构建或锁文件更新后，先运行 `npm ci --ignore-scripts --no-fund --no-audit`。日常浏览器迭代可执行以下两行。

```bash
npm run typecheck
npm run build
```

用桌面 Chrome 或 Edge 打开 `dist/Partia.html`。按改动选择[对应的短测试](../README.md#源码与复测)。例如修改随机 LFO 后，运行 `npm run test:random-lfo`。只改文档时，检查链接和示例即可。

### 3. 保存一次改动，再同步

**提交（commit）** 是本机可回看的记录。**推送（push）** 才会把这些提交送到公开仓库。下面用一次文档修改举例，请将文件名和提交说明换成本次实际内容。

```bash
git diff --stat
git diff -- README.md docs/RELEASING.md
git add -- README.md docs/RELEASING.md
git diff --cached --check
git diff --cached
git commit -m "Clarify the browser development workflow"
git push --no-follow-tags origin main
git status -sb
```

推送前确认当前分支为 `main`，并检查 `git log --oneline origin/main..HEAD` 列出的每个提交。要取消某个文件的暂存，可用 `git restore --staged -- 文件路径`，本地编辑仍会保留。已经公开的普通提交需要撤销时，优先用 `git revert 提交编号` 生成反向提交，检查通过后再推送。

公开提交会显示作者信息。可在 [GitHub 邮箱设置](https://github.com/settings/emails) 找到账号的隐私邮箱，用 `git config --local user.email "你的 GitHub 隐私邮箱"` 只设置当前项目。不要提交令牌、私人音频、本机路径和工作日志。构建产物、依赖及本机交接文件已经由 [忽略规则](../.gitignore) 排除。

## 处理反馈和外部改动

### 从 Issue 到修复

1. 先搜[已有问题](https://github.com/sinetune/Partia/issues)，重复问题可以链接到原讨论。故障优先确认运行格式、版本、预设和最短重现步骤。负载问题再看采样率、缓冲、同时按键数和齐奏层数。
2. 把能复现的问题缩成一个小测试。修复后写明实际验证的场景和仍待试用的部分。功能建议先明确希望达到的效果和必须保留的旧行为。
3. 在提交或 PR 说明中用 `Refs #123` 关联讨论。若希望合并到默认分支后关闭问题，可在 PR 说明写 `Fixes #123`。回复用户时区分「已合入 main」和「已发布到哪个版本」。
4. `.partia` 可能包含 B 区原始音频和自定义波表。公开复现优先使用工厂预设或可分享的最小素材。

### 审阅 Pull Request

外部贡献者可先在 GitHub 点 **Fork**，在自己的副本建分支，提交后向 `sinetune/Partia` 的 `main` 发起 Pull Request（PR）。请说明改动目的、重现步骤、测试结果和兼容性。项目源代码采用 [MIT License](../LICENSE)，第三方代码和素材请注明来源及许可。

维护者可按以下顺序审阅。

1. 在 **Conversation** 读改动目的，在 **Files changed** 看具体差异，特别留意工作流、安装脚本、依赖和打包逻辑。先审查内容，再在隔离环境试运行外部代码。
2. 对照预设检查音色、路由和旧文件读取。当前仓库仅配置了标签发布流程，普通 PR 不会自动执行该流程。没有自动检查结果时，要看本次实际做过哪些验证。
3. 需要调整就用 **Review changes → Request changes** 写清重现步骤。确认可合入时可用 **Squash and merge** 将这次贡献合成一条提交。
4. 合并后，在干净的本地 `main` 运行 `git pull --ff-only origin main`，再继续开发。

## 正式发布

**准备公开下载包时才执行本节。** 浏览器单独迭代时，停在普通推送即可。当前工作流即使收到预发布标签也会构建 Windows 插件。

1. 选一个尚未使用的版本。修复通常升补丁号，新增功能通常升次版本号。可用 `npm version patch --no-git-tag-version` 或 `npm version minor --no-git-tag-version`，二选一。它们更新 `package.json` 和锁文件，不会创建标签。
2. 同步修改 README 顶端和下载链接、`native/CMakeLists.txt`、`native/src/plugin.cpp` 和 `native/INSTALL.zh-CN.txt` 的版本号。在 `docs/releases/v<版本>.md` 写明兼容性、已测范围及已知限制。发布工作流会将该文件作为 Release 正文，缺少文件时由 GitHub 自动生成。运行 `npm run check:version`。
3. 按本次发布范围验证。若要本机预演完整分发，先构建当前版本的浏览器与原生插件，再执行 `npm run package:release`。该命令会重建 `dist/release/`。不要混用旧插件和新网页。
4. 提交并推送准备好的 `main`。确认工作区干净、当前提交与远端一致，并检查 [Releases](https://github.com/sinetune/Partia/releases) 和现有标签。以下命令会真正启动发布。

```bash
git fetch origin --tags
git status -sb
git rev-parse HEAD origin/main
```

确认两行提交编号相同，再执行以下命令。标签名由项目版本生成。

```bash
tag="v$(node -p "require('./package.json').version")"
node scripts/check-version.mjs "$tag" &&
git tag -a "$tag" -m "Partia $tag" &&
git push origin "refs/tags/$tag"
```

5. 在 [Actions](https://github.com/sinetune/Partia/actions/workflows/release.yml) 确认流程成功。工作流先检查版本、安装锁定依赖、运行类型检查和 Node 测试，然后构建并发布。含连字符的版本会标为预发布。发布使用 GitHub 提供的令牌，无需在仓库中保存个人令牌。
6. 打开 Release 的 **Assets**，核对 Windows 插件 ZIP、单文件 HTML、示例 ZIP 和 `SHA256SUMS.txt`。将这四个文件下载到同一目录时，可用 `sha256sum -c SHA256SUMS.txt` 校验。GitHub 自动生成的源码归档另列。

如果发布失败，先看第一个失败步骤的日志。临时网络故障可以重试失败的任务。需要改代码时，重跑旧标签仍然使用旧提交。优先修复后使用新的版本号，保留已经公开的标签和下载记录。
