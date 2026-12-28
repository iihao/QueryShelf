# Windows 外壳与安装包

QueryShelf 的 macOS 版本使用 Swift/WKWebView 原生外壳；Windows 版本使用
Electron 外壳，复用 `src/` 下的同一套 QueryShelf Web 界面。两条分发线各自独立：

- macOS：`build.sh` → `scripts/package-macos.sh` → `QueryShelf-<version>-macOS-<arch>.dmg`
- Windows：`npm run desktop:build` + `electron-builder` → `dist/electron/QueryShelf-<version>-Windows-x64-Setup.exe`

## 使用 Windows 版

1. 从 GitHub Releases 下载 Windows x64 Setup 安装包并运行。
2. 首次启动会在 `%APPDATA%\QueryShelf\` 下建立本地资料库。它与 macOS 版使用相同的
   `Library` / `Drafts` / `Backups` 数据布局。
3. 新构建支持「团队同步 → 连接 GitHub → 使用 GitHub 登录」。在浏览器授权后选择私有库即可，无需命令行工具。离线副本位于 `%APPDATA%\QueryShelf\GitHubTeams`，登录信息通过 Electron safeStorage 加密保存。
4. 如使用共享盘或本机克隆，请另行安装 Git for Windows。共享盘克隆保存在 `%APPDATA%\QueryShelf\Teams`。应用也能识别 `%APPDATA%\QueryShelf\Team`。通过「本机 Git」连接 GitHub.com 时仍需 GitHub CLI 与 Git 凭据。

Windows 版保留本地优先、离线使用、回收站、版本恢复、团队知识库和 AI 写 SQL。
API Key 勾选记住时通过 Electron `safeStorage`（Windows DPAPI）保存，不写入资料库。

实现说明与已知差异：

- 模型请求由 Electron 主进程发送，支持流式输出和普通 JSON 响应。流式连接中断时保留原草稿。仅允许 HTTPS 或本机 HTTP，已记住的密钥仅用于保存时的服务地址。
- Windows 版通过 `safeStorage` 加密密钥；macOS 原生版继续使用钥匙串。
- 支持只拉取、预览变更和逐项确认。两端都已提交的同文件冲突需要用 Git 工具合并。参阅[团队协作指南](team-sync.md)。
- Windows 安装包使用 Electron 45.8.2；安装包与可执行文件未配置商业代码签名证书，Windows SmartScreen 可能提示未知发布者。
- Windows 版首次运行不会自动读取 macOS 的 Application Support 数据；需要迁移时请从「版本与恢复 → 导出备份」后复制到 Windows 数据目录，或在新的资料库中导入内容。

## 源码启动与验证

在项目根目录的 PowerShell 中运行：

```powershell
npm ci                 # 首次安装，或依赖锁文件变化后运行
npm start              # 构建界面并启动桌面窗口
npm test               # 单元测试、宿主、模拟模型接口与本机 Git 仓库测试
npm run test:desktop   # 启动独立 Electron 测试窗口，用临时资料库验证归档、导入、搜索和恢复
```

桌面测试使用模拟剪贴板和文件选择器，不会读写用户的剪贴板或正式资料库。源码启动与安装版默认共享资料库；若已有窗口在运行，再次启动会激活该窗口。调试时可在启动前设置 `$env:QUERYSHELF_USER_DATA` 为一个独立的数据目录。

构建后可直接双击 `dist\electron\win-unpacked\QueryShelf.exe`，不能只复制这个文件。跨机器部署请使用下方的 Setup 安装包。

## 构建

前置：Node.js 22.12+（当前发布用 Node 24）；构建 Windows 包不要求本机安装 Windows，只需在 macOS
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
- `desktop/preload.cjs`：在隔离的渲染环境中通过 `window.queryShelf` 传递请求和响应，不暴露 Node.js 或 IPC 对象
- `desktop/host.cjs`：本地资料库、回收站、AI、备份、团队 Git 同步的跨平台宿主实现
- `scripts/build-desktop.mjs`：将 `src/app.js` 打包到 `desktop/dist` 并复制静态资源
- `scripts/package-macos.sh`：构建并挂载验证 macOS DMG
- `desktop/package.json`：electron-builder Windows NSIS 配置

## 发布注意

- 公开仓库只包含外壳、示例内容和构建脚本；真实团队内容继续放在私有 `QueryShelf-content`。
- 代码签名和公证使用外部证书，需在发布环境中另外配置；不要把证书、密码或令牌提交到仓库。
- 每次发布保留构建产物的 SHA-256，并在 Windows 实机上至少验证一次安装、首次启动、
  本地归档和团队同步。
