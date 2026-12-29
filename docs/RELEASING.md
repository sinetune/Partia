# Partia 开源与发布

Partia 的源代码采用 [MIT License](../LICENSE)。依赖的第三方组件保留各自许可证，构建时汇总到 `THIRD_PARTY.txt`；插件包、浏览器版和帮助页都会携带项目及第三方声明。

`dist/`、`work/`、`qa/` 和 `node_modules/` 是可重新生成的产物，不提交到 Git。对外分发包统一放在 GitHub Releases。`AGENTS.md` 与 `HANDOFF.md` 是面向本机协作的内部交接说明，含本机路径，已从公开仓库排除。

## 工作流做什么

[`.github/workflows/release.yml`](../.github/workflows/release.yml) 只由推送 `v*` 标签触发，运行在 GitHub 托管的 `windows-latest` 上：

1. 核对标签、`package.json` 版本以及构建脚本和原生插件中的版本号是否一致。
2. 用锁文件安装依赖，运行 TypeScript 类型检查和 Node 单元测试。
3. 从干净源码构建单文件浏览器版，再下载校验过的原生工具链和 SDK，编译 VST3、CLAP 并运行原有打包脚本。
4. 组装示例包与 Release 资产的 SHA-256 清单。
5. 保存 Actions 工作流产物，并用仓库自带的 `GITHUB_TOKEN` 创建 GitHub Release、上传文件。

不需要额外 Secrets 或个人访问令牌，工作流已声明 `contents: write`。如果组织或仓库禁用了 Actions 或写权限，需要在仓库的 **Settings → Actions → General** 中允许。CI 不运行浏览器操作回归、真实 DAW 或安装测试；这些仍需按 [README](../README.md) 的说明在真实环境试用。Windows 插件目前没有代码签名。

一个成功发布的 Release 包含：

| 文件 | 内容 |
|---|---|
| `Partia-<版本>-Windows-x64.zip` | CLAP、完整 VST3 目录、中文安装说明、项目 `LICENSE`、第三方声明和包内 `SHA256SUMS.txt` |
| `Partia-<版本>.html` | 可直接在桌面 Chrome / Edge 打开的单文件浏览器版 |
| `Partia-<版本>-Examples.zip` | 三个波表示例音色、试听、原始波表、编辑器和阅读说明 |
| `SHA256SUMS.txt` | 上述三个下载文件的 SHA-256 |

GitHub 还会自动为每个 Release 附上该标签的源码 ZIP 和 tar.gz。这些是源码；依赖由工作流按 `package-lock.json` 和 `native/prepare.py` 中的固定版本重新获取。

## 第一次把源码放到 GitHub

公开仓库是 <https://github.com/sinetune/Partia>。下面保留从零建库时的步骤，供迁移或重新初始化时参考；当前仓库已完成这些步骤。命令在 Git Bash 中、项目根目录执行：

```bash
git config user.name "sinetune"
git config user.email "sinetune@users.noreply.github.com"
git branch -m main
git add .
git status --short
git commit -m "Open source Partia 0.11.0"
git remote add origin https://github.com/sinetune/Partia.git
git push -u origin main
```

`user.name` 和 `user.email` 是提交作者信息，可以换成自己希望公开的名字和邮箱；邮箱也可以使用 GitHub 提供的 noreply 地址。提交前确认 `git status` 中没有 `AGENTS.md`、`HANDOFF.md`、`dist/`、`work/`、`qa/` 或 `node_modules/`；它们应被 `.gitignore` 排除。GitHub 网页上传或 Git 凭证按本机已有方式处理，不要把令牌写进远程地址或仓库文件。

推送 `main` 不会创建 Release。确认仓库 Actions 已启用并且允许工作流写入内容后，再推送版本标签。

## 发布当前版本

当前 `package.json` 是 `0.11.0`，对应标签必须是 `v0.11.0`：

```bash
git tag -a v0.11.0 -m "Partia 0.11.0"
git push origin v0.11.0
```

在 GitHub 仓库的 **Actions** 页可以看到运行过程。成功后，**Releases** 页会出现 `Partia 0.11.0` 和上表的四个资产。任一前置步骤失败时不会创建 Release，可以先查看失败日志。临时网络或服务故障可以直接重跑失败任务；如果要改代码、依赖或工作流本身，标签仍指向旧提交，重跑不会生效，必须先删除尚未发布的标签，把修复提交到 `main`，再在修复后的提交上重新打同一个标签：

```bash
git tag -d v0.11.0
git push origin :refs/tags/v0.11.0
# 提交修复后，在修复后的提交上重新执行前面的 git tag / git push 命令。
```

若已经生成过同名 Release，要在网页删除该 Release 后再删除并重推标签，否则同名标签或资产会导致后续步骤失败。

## 后续版本

先更新版本，再提交和打标签。例如升级补丁版本：

```bash
npm version patch --no-git-tag-version
npm run check:version
```

`npm version` 会改 `package.json` 和 `package-lock.json`；其余需要同步的位置由 `npm run check:version` 检查：

- `README.md` 标题下的版本号；
- `native/CMakeLists.txt` 的 `project(... VERSION ...)`；
- `native/src/plugin.cpp` 的 CLAP 插件版本；
- `native/INSTALL.zh-CN.txt` 首行版本。

把这四处改成与 `package.json` 相同的版本后再检查。发布说明、功能章节等叙述文字不要求随版本改动。确认输出 `version ... is consistent` 后提交：

```bash
git add .
git commit -m "Release v0.12.0"
git tag -a v0.12.0 -m "Partia 0.12.0"
git push origin main
git push origin v0.12.0
```

实际命令中的版本号要与新版本一致。带预发布后缀的版本照常打标签，例如 `0.12.0-beta.1` 对应 `v0.12.0-beta.1`，工作流会自动标记为 GitHub prerelease。标签与 `package.json` 不一致时，工作流在安装依赖前就会失败。

## 本地预演

在 Windows x64 的 Git Bash、项目根目录执行。原生部分首次需要联网，准备工具链和 SDK 可能需要一些时间：

```bash
npm ci --ignore-scripts --no-fund --no-audit
npm run typecheck
npm test
npm run build
npm run build:native
npm run package:release
```

成功后，发布文件位于 `dist/release/`。校验下载文件可在同一目录运行 `sha256sum -c SHA256SUMS.txt`，或用 Windows 的 `Get-FileHash` 逐个核对。请保留 `AGENTS.md`、`HANDOFF.md`、`work/` 和 `qa/` 在本机，不要为了打包把它们强制加入 Git。
