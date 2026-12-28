# Custom Agents Domain

`custom-agents` 保存用户自定义的 Agent：定义、每次变化的版本、项目范围、软删除和过期清理。共享合同在 [`@app/schemas/custom-agents`](../../../packages/schemas/src/custom-agents.ts)，本 domain 只负责业务规则与工作区 SQLite 持久化。共享合同同时提供新建 Agent 的默认图标（名称首个用户可见字）与默认颜色（按背景色相统计七种彩色里现有 Agent 用得最少的，并列取合同顺序，不自动用 gray；返回浅色底、图标跟随背景）纯函数，界面与 CLI 共用。颜色只存背景色相、浅/深档与图标色相（或 null 跟随背景），不存色值。

## 负责与不负责

- 负责：定义的业务约束、名称占用与内置名保留、版本冲突与历史恢复、软删除与恢复、超过 30 天的清理、按项目过滤读取。
- 不负责：运行时装配、Agent Registry、接口/命令/界面、模型与 Skill 是否存在、内置图标清单（定义里只记内置图标编号或文字，取图由调用方负责）、项目本身的创建删除、行动账本；也不读写现有内置 Agent 注册表。内置 Agent 名字由调用方通过 `reservedNames: () => readonly string[]` 端口传入。
- 可预期的业务失败（重名、版本冲突、找不到、已删除、已清除、过期不能恢复、标了不存在的项目）用 `status: 'failed'` 的判别联合返回，不抛异常。损坏的持久 JSON 与非法输入按仓库对持久数据和合同边界的约定显式抛错，不降级为空值或猜测修补。

## 入口与目录

- 公共入口：`index.ts` 导出 `createSqliteCustomAgents(db, options)`、schema provider 和相关类型。`options` 要求时钟端口 `now` 与 `reservedNames`，`newId` 缺省用 UUID。
- `definitions/customAgents.ts`：对外结果、失败联合与存取端口。
- `functions/customAgentRules.ts`：名称折叠（NFKC、去首尾空白、小写）、两版差在哪些字段、一轮回复里的改动还能不能撤销。
- `orchestration/createCustomAgents.ts`：建、改、删、恢复、版本恢复、过期清理、读取，以及一轮回复里改了哪些 Agent（`listRunChanges`）和撤销（`undoRunChange`）；每个写入都在一个写事务里完成前置检查和落盘。
- `infrastructure/sqlite/`：三张表、schema provider 与 SQLite 仓储。

## 表与字段

三张表由自己的 schema provider 以幂等 create-only DDL 建立，不提升 `SCHEMA_VERSION`，没有迁移步骤。

- `custom_agents`：当前状态。`id` 主键；`version` 当前版本号（从 1 起）；`name_key` 是 NFKC 加小写后的比较键；`name`、`icon_json`、`color`（存颜色对象的 JSON，读回按 schema 校验）供清理后展示；`definition_json` 保存当前完整定义，清理后为 NULL；`created_at`/`updated_at` 为毫秒时间；`deleted_at` 非空表示软删除。部分唯一索引只约束 `deleted_at IS NULL` 的 `name_key`，因此删除后名字立即释放。
- `custom_agent_versions`：`agent_id, version` 主键，保存该版 `definition_json`、`changed_by_json`、`created_at` 和可空的 `restored_from`（恢复来源版本号，普通保存为空）。
- `custom_agent_projects`：`agent_id, project_id` 主键和排列位置 `position`。`agent_id` 随 Agent 删除级联，`project_id` 外键指向 `projects(id)` 并随项目删除级联；项目删除只会去掉标签，不产生新版本。

## 不变量

- 名称按 Unicode NFKC 加小写比较，去首尾空白后 1–40 个字符且不含换行/控制字符；不能与未删除的自定义 Agent 或 `reservedNames()` 返回的内置 Agent 重名。删除、清理后的名字都不占用。
- 更新必须带 `expectedVersion`，不等于当前版本返回 `version_conflict` 并带上当前版本，不覆盖；定义与当前有效定义完全相同时不产生版本也不改 `updated_at`，返回当前。
- 当前读取的 `projectIds` 以 `custom_agent_projects` 关联表为准；序列化定义里的历史项目列表不会被当前读取当成有效标签。
- 历史恢复以该版定义为新版本，`restoredFrom` 记录来源版本号；已不存在的项目会去掉。恢复后名字被占用同样返回 `name_conflict`。
- 写入事务内完成检查与保存；定义输入和读回的 JSON 都按 `@app/schemas/custom-agents` 解析。

## 删除、恢复与清理

- 删除是软删除：`deleted_at` 置为当前时间，名字立刻释放；仍可按 `id` 和版本号读到原定义，供已经开始的运行使用。
- 删除后 30 天内可以恢复；名字被占用时返回 `name_conflict`，由调用方带新名字重试（改名恢复会产生新版本）。恢复原内容不新增版本。
- `purgeExpired(now)` 清理删除超过 30 天的 Agent：删除其全部版本与项目标签，并把当前行 `definition_json` 置空，只保留 `id`、名字、图标、颜色和删除时间。清理后 `read`/`readVersion` 返回 `status: 'purged'` 的墓碑信息，不当作 `not_found`；超过窗口尚未清理的恢复返回 `restore_expired`。
- 列表只返回未删除 Agent，按 `updated_at` 倒序、`id` 升序；`all` 不分项目，项目过滤分为 `this_project`（含该项目）、`unrestricted`（无任何项目标签）与 `other_projects`（有标签但不含该项目）。`listRecentlyDeleted` 返回还能恢复的已删除 Agent，最近删除的在前。
- 创建人和最近修改人从版本记录取。
- 一轮回复对同一个 Agent 改几次都合成一项：从第 1 版开始的算新建，否则列出和改之前那一版差在哪；改了又改回原样的不列。撤销新建等于删除，撤销修改等于恢复到改之前那一版，之后这一项标为已撤销（`undone`）；之后用户又改过就不能撤销，返回 `changed_later`。Agent 过了恢复期被清理后，版本记录一起删除，旧对话里不再显示这一项。

## 验证

```bash
pnpm --dir packages/schemas -s run build
pnpm -s exec vitest run src/domains/custom-agents
pnpm -s exec vitest run src/electron-main/services/database
```
