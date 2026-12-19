# 06 · 数据库与迁移

> 适用场景：插件需要自己的数据表；写 plugin migration；处理升级备份与回滚。

## 三种机制与分工

| 机制 | 用途 | 口径 |
|---|---|---|
| `pluginMigrations` | 可执行迁移，版本严格递增 | **插件建表、改表的唯一正道** |
| `ownedTables` | 升级前需要数据快照保护的表 | 必须声明，驱动升级备份/卸载不删表/数据归属 |
| `schemaProviders` | 启动时应用 DDL | 仅限 host 核心表；**插件不要用** |

## 规则

版本保留统一消费 `@plugin/backend/documentHistory` 的纯计划，插件自行合并内部依赖并在自有事务中删除/重链。
展示条数不是存储上限，旧的表名式 `pruneVersionTable` 接口已移除。成功保存后的维护失败只记录诊断，不能回滚保存。
涉及图片时先确认保留版本资产可达性，再通过 Host 精确释放文稿归属，并持久记录待重试的释放计划。
规则与恢复合同见 [文档历史](../../../src/domains/document-history/README.md)。

- 新增插件表结构变更必须走 plugin migration，不再塞进主应用全局 `SCHEMA_VERSION`。
- 全新 `workspace.sqlite` 由当前 host schema providers 直接落当前版本；随后只有当前安装插件的 lifecycle 可以建立各自 owned tables。当前 Host 基线是 v61，v1-v60 历史升级链已经删除，基线前数据库会在插件 lifecycle 之前失败。
- 官方插件 backend contribution 禁止声明 `schemaProviders`；`PLUGIN-GUARD-06-no-plugin-schema-providers` 会拦截。
- manifest 的 `migrations` 字段只声明版本和说明；真正的 `up` 实现在 backend contribution 的 `pluginMigrations`。
- `PluginMigrationRunner` 在一个事务里执行所有 pending migrations，并更新 `plugin_migrations` 与 `installed_plugins.schema_version`。
- `PluginUpgradeRunner` 在插件版本变化或存在 pending migration 时，按 `ownedTables` 创建同库数据快照；事务成功后丢弃快照，失败回滚。
- 只有旧后端真实查询、写入及重放均通过对照，才在迁移定义中填写最低兼容服务版本 `compatibleFromBackendVersion`。省略时，正在服务的插件等重启后执行该迁移。跳版本升级按每一步及实际驻留版本判断。
- 迁移需要读取或更新语义字段时，将迁移数据库交给 `createSemanticFieldPort`。Host 在同一连接和事务内执行，插件只操作自己的命名空间，不直接读写宿主表。界面字段作业在独立线程执行，线程中的语义记录端口只开放本插件文档的 `readWindow`，供改型时核对记录状态。
- 迁移 `up` 应尽量幂等，覆盖老库收养、新库首建和重启恢复。
- 事后插件化迁移允许使用 `CREATE TABLE IF NOT EXISTS` 同时覆盖缺表建表和老库收养；确认插件 lifecycle 在首次业务访问前执行后，必须退役对应 host schema provider，避免双真源漂移。
- `ownedTables` 声明必须与迁移真实建出的表一致，并有契约测试比对；声明表不存在时升级备份会 fail-fast，防止数据归属契约漂移被静默跳过。

## 表归属

插件运行时代码只直接读写 `ownedTables` 声明的自有表。自有表可以用外键引用 `workspace_nodes(id)` 或 `projects(id)` 并 `ON DELETE CASCADE`，让插件数据随节点或项目一起删除；这两张身份表的读取和写入，以及文本快照等其他 Host 表、其他插件的表，都走 Host 端口，例如 [`backend/workspaceDocumentProjection`](../../../packages/plugin-host-contract/README.md#workspace-文档投影端口) 的节点查询与更新时间写入。

- `pnpm run guard:plugin-table-ownership` 扫描 `packages/plugins/<id>/src` 里的 SQL，按“插件 × 访问方式 × 表”比对 `.baseline/plugin-table-access.txt`。访问方式分读取、写入、建表改表和外键引用；测试与 `dev/` 脚本不在范围内。
- baseline 记录守卫建立时已有的跨表访问，只允许减少。去掉一项后运行 `pnpm run guard:plugin-table-ownership:update` 收紧。
- 新增跨表访问会让门禁失败。先改用端口；端口确实缺能力时补端口。只有确需直接访问时才手工写入 baseline，并在提交说明里写明理由。
- 表名由模板插值拼出时记为动态表名，按文件登记；SQL 关键字须大写，小写写成的完整语句会被直接拦下。

## 语义口径（必须知道）

- **禁用 ≠ 数据冻结**：已安装但禁用的插件，启动时仍会执行 pending 迁移，保证重新启用即可用（如未来调整该口径需同步更新本节）。
- **普通卸载保留数据**。卸载移除运行文件与安装、启用状态，重装复用数据表与 `plugin_migrations` 账本。支持[可选数据清理](./14-lifecycle.md#可选数据清理)的插件可在卸载时或卸载后显式删除数据。清理会删除声明的自有表和迁移账本，并将 schema 版本归零。清理完成前不可安装。
- 激活指针在迁移成功后才写入。迁移仍必须可重入，因为崩溃可能发生在数据库事务或后续文件指针切换边界。

## 表来源判断（事后插件化场景）

v61 基线不再收养 v1-v60 Host 历史中的插件表。fresh 路径由已安装插件的 migration 建表；当前基线内若插件自身需要收养既有表，仍由该插件 migration 使用幂等 DDL 完成。对应 Host schema provider 不得为了兼容再次出现。详见 [17 重型插件开发进阶](./17-heavy-plugins.md) 第 5 节。
