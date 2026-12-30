# 团队同步：局域网共享盘与 GitHub 私有仓库

## 同事首次加入

先接受团队私有仓库的邀请，再用包含内置登录功能的 QueryShelf 构建完成以下步骤。无需安装 Git、GitHub CLI 或配置 SSH。

1. 打开「团队同步 → 连接 GitHub」，点「使用 GitHub 登录」。已有团队时点「切换团队 → GitHub」。
2. 点「复制验证码并打开 GitHub」。确认浏览器地址为 [github.com/login/device](https://github.com/login/device)，选择获邀的账号，粘贴本机显示的一次性验证码。确认应用为 **QueryShelf Team Sync** 后授权。请勿输入其他人发来的设备码。
3. 回到 QueryShelf。授权完成后会显示可访问的私有库。选中团队内容库，点「连接团队」。首次连接只下载资料，之后可离线查看和检索。
4. 使用「只拉取」获取同事的更新。需要发布时先点「预览同步」，核对涉及的片段和数据管理资料，再点「确认同步」。应用不会在启动时自动上传个人资料。

没有看到团队库时，可展开「找不到仓库？」并粘贴私有库地址核对访问权限。仍无法连接时，请确认已接受仓库邀请并让管理员检查安装范围。验证码过期或授权撤销后可以重新登录。如果要换账号，从「切换团队 → GitHub」进入，点「使用 GitHub 登录」读取当前账号，再点「退出本机登录」。退出会清除本机登录信息，保留离线副本。要撤销 GitHub 端授权，请前往 [GitHub 授权管理](https://github.com/settings/apps/authorizations)。

## 管理员设置

先按第 2 节初始化一个独立的私有内容库。将 [QueryShelf Team Sync](https://github.com/apps/queryshelf-team-sync) 安装到仓库所属账号，选择 **Only select repositories**，只勾选团队内容库。应用使用 Contents 读写和 Metadata 读取权限。应用可以公开安装，团队资料仍由各自的私有库权限保护。邀请每位成员加入内容库，成员使用个人账号授权。

内置连接按仓库编号缓存资料。macOS 存放于 `~/Library/Application Support/QueryShelf/GitHubTeams/`，Windows 存放于 `%APPDATA%\QueryShelf\GitHubTeams\`。缓存用于离线读取，请勿直接修改。登录令牌由 macOS 钥匙串或 Windows 系统加密存储保护，过期时会尝试续期。应用只在同步时连接 GitHub，登录与退出由成员操作。

| 连接方式 | 本机依赖 | 适用场景 |
| --- | --- | --- |
| GitHub 内置登录 | QueryShelf 和浏览器 | GitHub.com 私有内容库，使用默认分支 |
| 局域网共享盘 | Git 和共享目录权限 | 局域网内共用一个裸仓库 |
| 本机 Git | Git，连接 GitHub.com 时还需要 GitHub CLI | 已有克隆、自定义分支或内网 Git 服务 |

## 局域网共享盘快速开始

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

## 3. 已有本机 Git 仓库

原有克隆可继续使用。需要改用内置登录时，先处理原有克隆里的待推送提交，再从「切换团队 → GitHub」登录并选择同一仓库。新的离线副本与原克隆分开保存，未推送的本地改动不会迁移。要切回原有克隆，可在「本机 Git」页选择本地克隆目录。

保留 Git 工作流的成员可以继续用 SSH 或 HTTPS。使用 GitHub.com 时需要安装 GitHub CLI，运行 `gh auth login` 并配置 Git 凭据。仓库详情中的连接检查会在账号有写权限且两端版本一致时执行 `git push --dry-run`。已有克隆的只拉取仅依赖 Git。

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

QueryShelf 启动时会自动发现这个默认目录。也可以在「团队同步 → 本机 Git → 选择本地克隆目录」选择其他本地克隆目录；选择会保存到本机偏好，不会写入仓库。

第一次克隆后，在每个成员电脑上至少打开一次 QueryShelf。即使云端不可访问，本地目录仍然会作为完整内容库读取。团队内容进入：

- 数据字典、数据表、数据血缘（自动收集 DDL 与手动血缘）；
- 标准口径（带「团队共享」标记，可用于 AI 参考）；
- 共享码表与字段绑定（带「团队共享 · 只读」标记）；
- AI 写 SQL 的本地参考资料。

个人资料库始终优先保留在自己电脑上。勾选「同步数据管理」时，数据管理变更会进入发布预览；普通 SQL、Markdown、HTML、JSON 片段由用户在「团队同步」页选择后才会发布到团队库。数据血缘引用的片段会作为血缘依据自动带入。

## 4. 日常协作

- **只拉取** 获取团队新提交，在可以快进时更新本机团队库。不会整理、提交或上传个人资料。已勾选但未确认的变化仍在当前会话保留。
- **我的共享** 可按类型和状态筛选本机片段，按标题、文件名或个人标签查找。取消勾选或清空选择会跳过发布，保留团队已有资料。要移除共享，在当前筛选结果中勾选目标，点「移除共享」，核对列表并在预览中逐项确认。「仅团队」资料可以查看和复制，无法通过清空选择或批量操作移除。
- **同步数据管理** 默认开启，随预览收集 SQL 定义、口径、码表、字段绑定和手动血缘（包括血缘依赖的片段全文）。关闭后仅处理普通片段。此开关不影响已经提交到本机团队库、等待推送的历史。片段详情的「发布到团队」只将该项加入清单。
- **团队资料** 支持按标题、类型和正文检索，默认隐藏 DDL。点「包含 DDL」查看定义，点记录可复制正文；在片段预览中点「加入我的片段」可以复制为本地个人片段，或勾选多条记录后点「加入我的片段」批量纳入，在「全部片段」中编辑、加标签或收藏（不影响团队库）。导入时会记录源片段 ID，已导入过的团队片段会自动跳过，避免重复加入。片段显示创建人：内置 GitHub 同步使用 GitHub 协作昵称（登录名）并写入片段文件，旧片段会从 GitHub 提交历史回填；连接团队后新建的本地片段也会记录当前 GitHub 昵称；本机 Git / 共享盘模式使用仓库提交署名；「加入我的片段」会保留创建人。标准口径、共享码表和血缘仍在对应页面查看。
- **活动记录** 展示最近 12 次提交的时间、署名、摘要和短版本号；当前版本标记为「当前」，其他版本可点「回滚」。回滚会在确认后把团队资料恢复到所选版本的内容，创建一个新的回滚提交并推送到远端，不改写已有 Git 历史；其他成员下次拉取后生效。远端已有新提交或目标不在当前分支历史中时会停止并提示先拉取核对。「重新读取」仅重读本地，远端状态以上次拉取为准。

### 预览与确认

1. 点「预览同步」会拉取并合并远端提交，刷新本地团队库，随后列出拟新增、更新和移除的文件以及待推送的已有提交。取消预览不会回退已拉取的团队内容。
2. 展开「查看差异」对照原文。个人版和团队版同时改动时逐项选择「保留团队」或「采用本机」。这两种选择都不会改写个人文件。每次移除也需明确选择。提交前请检查 SQL 正文、原文、备注和血缘依赖是否含敏感内容。绑定与码表、血缘与片段需成套保留。
3. 点「确认同步」后再次校验仓库版本及共享计划。内置 GitHub 同步将本次变更合并到一个提交，按预览版本更新默认分支，禁止强推。发生并发修改或网络中断时，请先只拉取并核对远端结果，再重新预览。本机 Git 模式会保留推送失败的本地提交，方便重新核对。
4. 未提交的勾选保留在当前会话中，重新预览时需要重新核对冲突。只有已提交的团队文件与同步基线持久保存。移除共享文件不会删除 Git 历史。

### 单独修改口径和血缘

- 新建口径默认保存到本机。选择「团队仓库」可以直接发布，已有团队口径也可以编辑、启停或删除。从「团队资料」打开普通 SQL 片段，点「设置上下游」可修改手动血缘。推送前会列出目标团队、分支和拟提交的内容。点「确认推送」才会提交并上传。
- 有待上传提交时，请先用「预览同步」核对和处理。若同事更新了同一份资料，应用会停止本次写入。先保留自己的修改内容，再拉取并重新编辑。

### 冲突与恢复

- 内置 GitHub 连接会拒绝非私有库、变更的仓库标识、不完整的目录树和损坏的资料。单个文件上限 2 MB，下载的资料总量上限 80 MB。远端默认分支变更后需要重新连接。
- 若仓库启用了分支保护，账号拥有写权限也可能无法直接提交。请遵循团队的评审和合并流程。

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

`tests/github-cloud.test.js` 使用模拟的 GitHub API 验证设备授权、续期、离线缓存、冲突与提交，不需要真实凭据。

`tests/team.test.js` 覆盖团队数据合并规则、优先级和内容导出白名单；`examples/team-content/` 可作为不接触真实团队数据的示例。
