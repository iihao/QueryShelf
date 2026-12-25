# QueryShelf 示例团队内容库

这是随公开外壳仓库提供的**脱敏示例**，用来演示团队内容格式。

如果要在 QueryShelf 中试用：

```bash
cp -R examples/team-content "$HOME/Library/Application Support/QueryShelf/Team"
```

真实团队请使用独立的私有 Git 仓库；不要把真实 DDL、业务口径或码表放进公开仓库。

目录说明：

- `rows/`：共享 SQL/DDL 片段（一文件一资源）
- `standards/`：标准口径
- `codebooks/`：共享码表
- `bindings/`：字段与码表绑定
- `lineage/`：手动血缘

格式说明见公开外壳仓库的 [`docs/team-sync.md`](../../docs/team-sync.md)。
