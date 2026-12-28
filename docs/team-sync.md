# 团队同步：局域网共享盘与 GitHub 私有仓库

QueryShelf 的团队协作采用 **Local-First（本地优先）**：

- 公开外壳仓库保存界面、解析引擎、同步协议、示例数据与文档。
- 每个团队使用独立的 **私有 Git 仓库** 保存自动管理的数据血缘、数据表、数据字典、共享码表和标准口径，以及用户选择共享的片段和文件。
- 每台电脑都有所用分支的独立克隆。QueryShelf 平时只读取本地仓库，离线查看、检索和 AI 引用都不需要联网。
- 每次拉取、预览和发布由成员手动发起。无需常驻服务，应用不会在启动时推送资料。

## 两种共享方式

| | 局域网共享盘 | GitHub / 远程 Git 仓库 |
| --- | --- | --- |
| 团队库位置 | 共享盘上的裸仓库 `QueryShelf-Team.git` | GitHub 私有仓库（或内网 Git 服务），上游分支 `origin/main` |
| 创建团队 | 应用内「创建团队」，选择共享盘父目录 | 在 GitHub 创建私有仓库，按下方步骤初始化并推送到 `main` |
| 加入团队 | 应用内「加入团队」，选择 `QueryShelf-Team.git` 或其父目录 | 点「连接 GitHub」填写私有仓库地址，或选择已有本地克隆 |
| 拉取更新 | 「只拉取」，从共享目录快进本机克隆 | 「只拉取」，`git fetch` 后快进到 `origin/main` |
| 上传共享 | 「预览同步」→「确认同步」，推送到共享目录 | 「预览同步」→「确认同步」，`git push` 到 GitHub |
| 权限 | 共享盘目录权限 | GitHub CLI 核验账号权限，本机 Git 凭据负责拉取和推送 |

已有私有库的成员可直接从第 3 节开始。内网 Git 服务可用「选择本地克隆目录」接入，GitHub.com 的权限检查只适用于标准 GitHub.com 地址。

## 方式一：局域网共享盘快速开始

1. 准备一处所有成员都能访问的共享盘，例如 NAS 上专门授权给项目组的目录。各台电脑安装 Git。Windows 使用 Git for Windows，macOS 使用系统 Git。
2. 创建人进入「团队同步」，已有团队时先点「切换团队」。选择「创建团队」，填写团队名称与提交署名，选中共享盘上的父目录。程序创建 `QueryShelf-Team.git`，初次只提交清单。已有同名目录时停止，不覆盖旧库。
3. 同事在自己的电脑上点「加入团队」，填写自己的署名，选择同一个 `QueryShelf-Team.git` 或其父目录。每人获得独立的本地克隆。Mac 默认放在 `~/Library/Application Support/QueryShelf/Teams/`，Windows 放在 `%APPDATA%\QueryShelf\Teams\`。再次加入同一路径会复用本机克隆，点「只拉取」获取新版本。
4. 先用一条无敏感信息的片段试运行。创建人关闭「同步数据管理」，勾选片段，点「预览同步」，核对清单，再点「确认同步」。另一位成员点「只拉取」，在「团队资料」搜索标题并查看正文。
5. 成员通过共享盘权限获得读取或写入能力。署名只用于活动记录，不能验证身份。请只选择受信任的目录。不要把个人 Library 或本机克隆目录直接给多人同时写入。

共享盘要支持 Git 使用的文件锁与重命名操作。不同用户若遇到仓库所有权、挂载权限或锁文件问题，请让管理员检查共享配置，或用内网 Git 服务托管团队库。不要全局关闭 Git 的目录安全检查。使用内网 Git 服务或已有私有仓库时，可跳过共享盘建库步骤，直接选择已克隆的目录。

## 1. 两个仓库，不放进同一个 Git 历史

推荐的组织方式：

```text
queryshelf/                    # 公开外壳（Public）
├── src/                       # 程序代码
├── examples/team-content/     # 脱敏示例内容
├── scripts/team-content.mjs   # 初始化/导出/校验私有内容的本地脚本
└── docs/team-sync.md

queryshelf-content/            # 私有团队内容（Private）
├── queryshelf.team.json       # 团队清单：format=queryshelf-team, schemaVersion=1
├── rows/<id>.json             # 共享 SQL / DDL
├── standards/<id>.json        # 标准口径
├── codebooks/<id>.json        # 共享码表
├── bindings/<sha256>.json     # 字段与码表的绑定关系
├── lineage/<rowId>.json       # 手动数据血缘
├── README.md
├── .gitattributes
└── .gitignore
```

不要把私有内容作为公开仓库必须初始化的 submodule，也不要在公开仓库里放私有仓库的凭据。两个仓库的 Git 历史应该相互独立。如果之前误提交过真实内容，应先重写历史或新建公开仓库，不能只在新提交里删除。

## 2. 首次创建私有内容库

在 GitHub 上创建 **Private** 仓库，例如 `your-account/queryshelf-content`，然后：

```bash
# 空目录的初始化可以用脚本；已有私有仓库直接 clone 即可
node scripts/team-content.mjs init \
  --dir "/Users/you/Desktop/QueryShelf-content" \
  --name "我的团队知识库"

node scripts/team-content.mjs export \
  --dir "/Users/you/Desktop/QueryShelf-content" \
  --library "$HOME/Library/Application Support/QueryShelf/Library"

node scripts/team-content.mjs validate --dir "/Users/you/Desktop/QueryShelf-content"
```

首次使用脚本导出时，默认内容包括：

- `ddl === true` 的 SQL 定义片段（进入数据字典与血缘）；
- 全部标准口径；
- 全部共享码表及有效绑定；
- 能与已导出片段对应的手动血缘。

脚本的默认导出不会包含普通个人 SQL、Markdown、收藏、标签、AI 会话、API Key 或检索反馈；只有显式传入 `--all` 才会导出全部片段，`--include-referenced` 会补齐被手动血缘引用到的非 DDL 片段。日常在桌面应用中使用时，团队同步会自动收集数据管理内容，普通片段则在「团队同步」页由用户勾选。导出只是写本地文件，不会上传。检查 `git diff` 后再提交和推送。

```bash
cd "/Users/you/Desktop/QueryShelf-content"
git add -A
git commit -m "Import initial team knowledge"
git branch -M main
git remote add origin git@github.com:your-account/queryshelf-content.git
git push -u origin main
```

## 3. 连接已有的 GitHub 私有库

1. 请管理员邀请每位成员加入内容库。每台电脑安装 Git 和 GitHub CLI，在终端运行 `gh auth login`，使用自己的账号登录 GitHub.com。使用 SSH 时请配置该账号的 SSH 密钥，使用 HTTPS 时可运行 `gh auth setup-git` 配置 Git 凭据。
2. 打开「团队同步 → 连接 GitHub」。如果已连接其他团队，点「切换团队 → GitHub 私有库」。粘贴形如 `https://github.com/your-account/queryshelf-content` 的仓库地址，选择 SSH 或 HTTPS，填写提交署名。请勿把令牌写入地址。
3. 点「验证并连接」。应用核对私有状态和账号权限，将默认分支克隆到应用数据目录的 `Teams/` 下。清单与内容通过校验后才切换团队。连接过程中不会上传个人资料。已有本机克隆可继续使用，无需再次连接。
4. 打开「仓库详情 → 检查连接」核对远端、账号权限、分支和本机文件。两端版本相同且账号有写权限时，应用会运行 `git push --dry-run`，不写远端。分支保护规则和服务器端校验仍可能拒绝实际推送。
5. 首次使用先「只拉取」。已有克隆的只拉取仅依赖 Git。通过标准 GitHub.com 地址连接、检查、预览和推送都需要 GitHub CLI。若核验失败，确认 `gh auth status` 的账号、Git 使用的凭据和仓库访问权限。只读成员可以拉取，无需写权限。

### 可选方式：在终端克隆到默认目录

```bash
git clone git@github.com:your-account/queryshelf-content.git \
  "$HOME/Library/Application Support/QueryShelf/Team"
```

Windows（PowerShell）：

```powershell
git clone git@github.com:your-account/queryshelf-content.git "$env:APPDATA\QueryShelf\Team"
```

Windows 版使用 Electron 外壳，详细的安装包、数据目录与已知差异见 [windows-shell.md](windows-shell.md)。

QueryShelf 启动时会自动发现这个默认目录。也可以在左侧「团队同步」→「选择本地克隆目录」选择其他本地克隆目录；选择会保存到本机偏好，不会写入仓库。

第一次克隆后，在每个成员电脑上至少打开一次 QueryShelf。即使云端不可访问，本地目录仍然会作为完整内容库读取。团队内容进入：

- 数据字典、数据表、数据血缘（自动收集 DDL 与手动血缘）；
- 标准口径（带「团队共享」标记，可用于 AI 参考）；
- 共享码表与字段绑定（带「团队共享 · 只读」标记）；
- AI 写 SQL 的本地参考资料。

个人资料库始终优先保留在自己电脑上。勾选「同步数据管理」时，数据管理变更会进入发布预览；普通 SQL、Markdown、HTML、JSON 片段由用户在「团队同步」页选择后才进入 `Team/` 与私有仓库。数据血缘引用的片段会作为血缘依据自动带入。

## 4. 日常协作

- **只拉取** 获取团队新提交，在可以快进时更新本机团队库。不会整理、提交或上传个人资料。已勾选但未确认的变化仍在当前会话保留。
- **我的共享** 可按类型和状态筛选本机片段，按标题、文件名或个人标签查找。取消勾选或清空选择会跳过发布，保留团队已有资料。要移除共享，在当前筛选结果中勾选目标，点「移除共享」，核对列表并在预览中逐项确认。「仅团队」资料可以查看和复制，无法通过清空选择或批量操作移除。
- **同步数据管理** 默认开启，随预览收集 SQL 定义、口径、码表、字段绑定和手动血缘（包括血缘依赖的片段全文）。关闭后仅处理普通片段。此开关不影响已经提交到本机团队库、等待推送的历史。片段详情的「发布到团队」只将该项加入清单。
- **团队资料** 支持按标题、类型和正文检索，默认隐藏 DDL。点「包含 DDL」查看定义，点记录可复制正文。标准口径、共享码表和血缘仍在对应页面查看。
- **活动记录** 展示本机团队分支最近 12 次提交的时间、署名、摘要和短版本号。「重新读取」仅重读本地，远端状态以上次拉取为准。

### 预览与确认

1. 点「预览同步」会拉取并合并远端提交，刷新本地团队库，随后列出拟新增、更新和移除的文件以及待推送的已有提交。取消预览不会回退已拉取的团队内容。
2. 展开「查看差异」对照原文。个人版和团队版同时改动时逐项选择「保留团队」或「采用本机」。这两种选择都不会改写个人文件。每次移除也需明确选择。提交前请检查 SQL 正文、原文、备注和血缘依赖是否含敏感内容。绑定与码表、血缘与片段需成套保留。
3. 点「确认同步」后再次校验仓库版本及共享计划。若确认失效，返回重新预览。计划中的文件在本机提交后以普通推送同步至同名上游分支，应用不执行强推。网络故障或权限不足时，已经完成的本地提交会保留，重新预览时可核对这些提交。
4. 未提交的勾选保留在当前会话中，重新预览时需要重新核对冲突。只有已提交的团队文件与同步基线持久保存。移除共享文件不会删除 Git 历史。

### 单独修改口径和血缘

- 新建口径默认保存到本机。选择「团队仓库」可以直接发布，已有团队口径也可以编辑、启停或删除。从「团队资料」打开普通 SQL 片段，点「设置上下游」可修改手动血缘。推送前会列出目标团队、分支和拟提交的内容。点「确认推送」才会提交并上传。
- 有待上传提交时，请先用「预览同步」核对和处理。若同事更新了同一份资料，应用会停止本次写入。先保留自己的修改内容，再拉取并重新编辑。

### 冲突与恢复

- 拉取前会检查新版本的清单、JSON 和依赖。若远端资料损坏，工作区会保留上一版。请同事在远端修正后重新拉取。

- 工作区已有未提交修改时，先在 Git 工具中核对并保存变更。请勿直接删除工作区。
- 本地和上游都已有独立提交，且修改了同一文件时，先在 Git 工具中合并已提交的两个版本，再回应用「重新读取」并重新预览。
- 若误移除文件，可在「活动记录」找出移除前的版本，在本机团队克隆中用 Git 工具从该版本恢复对应文件并创建新提交。检查相关绑定和血缘后再次预览推送。已发给团队的内容无法通过移除操作从其他成员电脑或历史记录中彻底收回。

## 5. 内容格式

所有文件 UTF-8 JSON。资源 ID 是稳定标识；团队版本会覆盖本地同 ID 的个人副本用于数据管理和检索，但不会删除个人资料库。

### `rows/<id>.json`

```json
{
  "schemaVersion": 1,
  "id": "稳定-id",
  "kind": "SQL",
  "name": "标题",
  "body": "正文",
  "raw": "原始正文",
  "ddl": true,
  "time": 1766000000000
}
```

`kind` 可以是 `SQL`、`MD`、`HTML`、`JSON`。个人收藏、标签和本地分析缓存不写入团队文件。

### `standards/<id>.json`

与本地口径兼容：`id`、`name`、`aliases`、`sql`、`note`、`enabled`。

### `codebooks/<id>.json`

`id`、`name`、`items: [{value,label}]`、`source`。`items` 中编码应唯一。

### `bindings/<sha256>.json`

```json
{"schemaVersion":1,"key":"[\"demo.orders\",\"status\"]","bookId":"demo-order-status"}
```

`key` 是 `JSON.stringify([表名小写, 字段名小写])`。`bookId` 必须引用团队 `codebooks/` 中存在的码表。

### `lineage/<rowId>.json`

```json
{"schemaVersion":1,"rowId":"稳定-id","upstream":["demo.orders"],"downstream":[]}
```

### `queryshelf.team.json`

```json
{
  "format": "queryshelf-team",
  "schemaVersion": 1,
  "teamName": "示例团队",
  "createdAt": "2026-12-25T00:00:00.000Z"
}
```

## 6. 权限、安全与已知边界

- 私有仓库只邀请需要访问的成员；使用个人 GitHub 账号和本机凭据，不要把个人访问令牌写进仓库、配置或截图。
- 公开外壳不包含真实 DDL、表名、口径或码表；示例目录只使用虚构表。公开发布前应检查工作区和 Git 历史（`git log -p`、`git status`）。
- GitHub 私有仓库是访问控制而非端到端加密。成员已经克隆的内容无法远程收回；移出团队只能撤销其后续 Git 访问。
- 团队码表和字段绑定在资料页只读。可在本机维护对应资料，预览确认后发布。
- 如果数据不能放到 GitHub 云端，可将同一私有 Git 仓库放到内部 Git 服务；外壳与同步流程不变。

## 7. 验证

```bash
npm test
bash build.sh
```

`tests/team.test.js` 覆盖团队数据合并规则、优先级和内容导出白名单；`examples/team-content/` 可作为不接触真实团队数据的示例。
