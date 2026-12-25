# Windows 外壳与安装包

QueryShelf 的 macOS 版本使用 Swift/WKWebView 原生外壳；Windows 版本使用
Electron 外壳，复用 `src/` 下的同一套 QueryShelf Web 界面。两条分发线各自独立：

- macOS：`build.sh` → `scripts/package-macos.sh` → `QueryShelf-<version>-macOS-<arch>.dmg`
- Windows：`npm run desktop:build` + `electron-builder` → `dist/electron/QueryShelf-<version>-Windows-x64-Setup.exe`

## 使用 Windows 版

1. 从 GitHub Releases 下载 Windows x64 Setup 安装包并运行。
2. 首次启动会在 `%APPDATA%\QueryShelf\` 下建立本地资料库。它与 macOS 版使用相同的
   `Library` / `Drafts` / `Backups` 数据布局。
3. 可在「团队同步」创建或加入局域网共享库。共享盘克隆位于 `%APPDATA%\QueryShelf\Teams`。团队同步也会寻找 `%APPDATA%\QueryShelf\Team`，也可以在「团队同步」里选择已有克隆目录。
   Git 同步需要系统已安装 **Git for Windows**，并可在终端中找到 `git`。

Windows 版保留本地优先、离线使用、回收站、版本恢复、团队知识库和 AI 写 SQL。
API Key 勾选记住时通过 Electron `safeStorage`（Windows DPAPI）保存，不写入资料库。

实现说明与已知差异：

- 模型请求由 Electron 主进程代理，使用非流式 `fetch`；界面仍显示发送/连接/完成阶段并支持中止，但不逐字显示 SQL 流。
- Windows 版通过 `safeStorage` 加密密钥；macOS 原生版继续使用钥匙串。
- 支持只拉取、预览变更和逐项确认。两端都已提交的同文件冲突需要用 Git 工具合并。参阅[团队协作指南](team-sync.md)。
- Windows 安装包使用 Electron 45.8.2；安装包与可执行文件未配置商业代码签名证书，Windows SmartScreen 可能提示未知发布者。
- Windows 版首次运行不会自动读取 macOS 的 Application Support 数据；需要迁移时请从「版本与恢复 → 导出备份」后复制到 Windows 数据目录，或在新的资料库中导入内容。

## 构建

前置：Node.js 22+（当前发布用 Node 24）；构建 Windows 包不要求本机安装 Windows，只需在 macOS
或 Linux 上运行 electron-builder（electron-builder 会自动下载 Windows Electron 运行时和 NSIS）。

```bash
npm ci
npm test

# macOS（本机架构；当前发布为 Apple Silicon arm64）
npm run dist:mac

# Windows x64 NSIS 安装包
npm run dist:win
```

产物：

```text
dist/QueryShelf-<version>-macOS-<arch>.dmg
dist/QueryShelf-<version>-macOS-<arch>.dmg.sha256
dist/electron/QueryShelf-<version>-Windows-x64-Setup.exe
```

相关文件：

- `desktop/main.cjs`：Electron 窗口、菜单、安全存储与宿主 IPC
- `desktop/preload.cjs`：把 `window.webkit.messageHandlers.host` 接到 Electron IPC
- `desktop/host.cjs`：本地资料库、回收站、AI、备份、团队 Git 同步的跨平台宿主实现
- `scripts/build-desktop.mjs`：将 `src/app.js` 打包到 `desktop/dist` 并复制静态资源
- `scripts/package-macos.sh`：构建并挂载验证 macOS DMG
- `desktop/package.json`：electron-builder Windows NSIS 配置

## 发布注意

- 公开仓库只包含外壳、示例内容和构建脚本；真实团队内容继续放在私有 `QueryShelf-content`。
- 代码签名和公证使用外部证书，需在发布环境中另外配置；不要把证书、密码或令牌提交到仓库。
- 每次发布保留构建产物的 SHA-256，并在 Windows 实机上至少验证一次安装、首次启动、
  本地归档和团队同步。
