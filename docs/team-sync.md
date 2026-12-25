# 团队同步：公开外壳 + 私有内容库

QueryShelf 的团队协作采用 **Local-First（本地优先）**：

- 公开外壳仓库保存界面、解析引擎、同步协议、示例数据与文档。
- 每个团队使用独立的 **私有 Git 仓库** 保存真实 DDL、标准口径、共享码表和手动血缘。
- 每台电脑都有私有仓库的完整克隆。QueryShelf 平时只读取本地仓库，离线查看、检索和 AI 引用都不需要联网。
- 没有实时同步。点击「立即同步」时才执行 `git fetch`、必要时 `git merge`，然后 `git push`。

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

默认导出内容：

- `ddl === true` 的 SQL 定义片段（进入数据字典与血缘）；
- 全部标准口径；
- 全部共享码表及有效绑定；
- 能与已导出片段对应的手动血缘。

默认不会导出普通个人 SQL、Markdown、收藏、标签、AI 会话、API Key 或检索反馈。只有显式传入 `--all` 才会导出全部片段；`--include-referenced` 会补齐被手动血缘引用到的非 DDL 片段。导出只是写本地文件，不会上传。检查 `git diff` 后再提交和推送。

```bash
cd "/Users/you/Desktop/QueryShelf-content"
git add -A
git commit -m "Import initial team knowledge"
git branch -M main
git remote add origin git@github.com:your-account/queryshelf-content.git
git push -u origin main
```

## 3. 每台电脑设置一次

```bash
git clone git@github.com:your-account/queryshelf-content.git \
  "$HOME/Library/Application Support/QueryShelf/Team"
```

Windows（PowerShell）：

```powershell
git clone git@github.com:your-account/queryshelf-content.git "$env:APPDATA\QueryShelf\Team"
```

Windows 版使用 Electron 外壳，详细的安装包、数据目录与已知差异见 [windows-shell.md](windows-shell.md)。

QueryShelf 启动时会自动发现这个默认目录。也可以在左侧「团队同步」→「选择团队内容仓库」选择其他本地克隆目录；选择会保存到本机偏好，不会写入仓库。

第一次克隆后，在每个成员电脑上至少打开一次 QueryShelf。即使云端不可访问，本地目录仍然会作为完整内容库读取。团队内容进入：

- 数据字典、数据表、数据血缘（由团队 DDL 重建）；
- 标准口径（带「团队共享 · 只读」标记，可用于 AI 参考）；
- 共享码表与字段绑定（带「团队共享 · 只读」标记）；
- AI 写 SQL 的本地参考资料。

个人资料库始终优先保留在自己电脑上；只有团队资料会进入 `Team/` 与私有仓库。

## 4. 日常协作

1. 打开一条个人 SQL/DDL 片段，点击详情里的「发布到团队」。这只是写入本机私有克隆并创建一个本地提交，不需要联网。
2. 在「团队同步」点击「立即同步」。QueryShelf 使用系统 `/usr/bin/git` 执行：
   - 检查工作区是否干净；
   - `git fetch`；
   - 若落后则 `merge --ff-only`（无本地领先提交）或 `git merge --no-edit`；
   - 若有待上传提交则 `git push origin HEAD`。
3. 同步成功后重新读取本地内容并刷新数据字典、标准口径、码表与 AI 参考。

默认只在手动点击时同步，不轮询、不常驻后台连接。每台电脑完整保存团队库，GitHub 只是交换点；GitHub 暂时不可用时，本地查看、搜索、编辑和 AI 引用都不受影响。若 GitHub 永久不可用，本地克隆仍可单机使用；换远端只需在克隆中配置新的 `origin`。本机执行 Git 时禁用仓库 hooks、关闭交互式凭据提示，避免意外阻塞或运行仓库里的脚本。

### 冲突和覆盖

- 不同文件的修改由 Git 自动合并；这是推荐把每个资源拆成独立 JSON 文件的原因。
- 同一文件同一处被多人修改时，`git merge` 可能冲突。QueryShelf 会中止合并、保留本地完整副本，并在「团队同步」列出冲突文件，不执行强制推送。
- 此时用 Git 工具检查差异并手动解决，再回到 QueryShelf 点击同步。解决冲突后建议 `git add <文件>`、`git commit` 再同步。
- DDL 原文、同一码表文件或同一标准口径文件中的并发修改需要人工判断，程序不静默覆盖。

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

- 私有仓库只邀请五名团队成员；使用个人 GitHub 账号和本机凭据，不要把个人访问令牌写进仓库、配置或截图。
- 公开外壳不包含真实 DDL、表名、口径或码表；示例目录只使用虚构表。公开发布前应检查工作区和 Git 历史（`git log -p`、`git status`）。
- GitHub 私有仓库是访问控制而非端到端加密。成员已经克隆的内容无法远程收回；移出团队只能撤销其后续 Git 访问。
- 本版本的界面支持发布个人 SQL/DDL 到团队；标准口径、码表和手动血缘在界面中是团队只读视图。初始导入或后续批量维护可使用本脚本与 Git 手工提交。避免通过界面把团队只读内容误写回个人库。
- 如果数据不能放到 GitHub 云端，可将同一私有 Git 仓库放到内部 Git 服务；外壳与同步流程不变。

## 7. 验证

```bash
npm test
bash build.sh
```

`tests/team.test.js` 覆盖团队数据合并规则、优先级和内容导出白名单；`examples/team-content/` 可作为不接触真实团队数据的示例。
