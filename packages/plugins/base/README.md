# 多维表格

`base` 为项目文档树提供 `.base` 文档。侧栏新建的表可以打开、复制和移入回收站。空表只保存格式版本 `1` 和空的视图列表。每张副本有自己的节点与正文，移入回收站会保留正文。打开文档时先检查格式，遇到无法读取的内容会报错。

## 目录与入口

| 位置 | 职责 |
| --- | --- |
| [`src/backend/features/baseDocument`](./src/backend/features/baseDocument) | 文档类型钩子、内容校验和 `base_documents` 迁移。创建或复制时，节点、正文、只读文本快照在同一工作区事务里提交。 |
| [`src/cli`](./src/cli) | `linnya-base` 和独立 CLI 共用帮助入口。当前只提供 `--help`，不申请工作区数据权限。 |
| [`src/renderer/features/baseDocument`](./src/renderer/features/baseDocument) | 文件会话读取正文，打开成功后挂载表格根组件。当前页面显示“还没有列”。 |
| [`src/renderer/dev`](./src/renderer/dev) | 开发页的挂载入口、合成数据源及其合同测试。独立页面的 HTML 和 Vite 配置在 [`dev/renderer`](./dev/renderer)。 |
| [`src/shared`](./src/shared) | 跨层定义及从插件声明派生的元数据。插件使用现有 Workspace 文档接口，文本投影仅供读取。 |

## 三处共用定义

通过 `@plugin/base/shared` 取用以下类型。网格的数据读写只依赖 `BaseRowWindowSource`。

- [列类型登记表](./src/shared/definitions/columnTypes.ts)定义首批 13 个标识及登记项。每项声明底层存储、校验、排序键、文字投影和可转换的目标类型。显示类型和存储分开命名，状态可复用单选存储。
- [行窗口数据源](./src/shared/definitions/rowWindow.ts)定义按容器、排序和可见列读取窗口、计数、按稳定行 ID 定位、订阅变更和带期望行版本的单格写入。行号从零开始，`limit` 为正的最大行数，游标从上一页末行之后继续。末页返回 `null`。变更通知后重取受影响的窗口，取消订阅使用 `subscribe` 返回的函数。
- [视图与命令回执](./src/shared/definitions/view.ts)定义网格、看板和画廊的布局描述，列的顺序与宽度、筛选、排序、单层分组和三档行高。筛选条件沿用公开的 `ProjectFieldCondition`。未设排序的视图没有排序条件，手动行序归记录。通用回执按 `ok` 区分成功结果与错误码、说明。骨架阶段尚未保存非空视图。

## 独立开发页

在仓库根目录运行 `pnpm --filter @plugin/base dev`。在 Vite 打印的本地地址打开 `/dev/renderer/?rows=100000&columns=100&delayMs=20`。`rows`、`columns`、`delayMs` 均为非负整数，默认是 100000 行、12 列、0 毫秒。每次窗口请求独立延迟指定时长。

页面把同一份 `{ containerId, columnIds, source }` 作为 `table` 属性传给 `BaseTable.vue`，也通过 `window.baseFixture` 暴露给浏览器探针。容器是 `sample`，行 ID 从 `r0` 起，列 ID 从 `c0` 起。合成值由行列位置决定，手动顺序只生成请求的行列。显式排序会在内存建立一份全表行号索引。写入仅保留本次页面内的改动，过期版本会收到冲突回执。

## 并行修改约定

以下共用文件只由主线修改。功能分支在各自的功能目录开发，需要调整共用合同时交由主线统一登记。

- 插件声明 [`plugin.json`](./plugin.json) 和 [包元数据](./src/shared/manifest/basePlugin.ts)。
- 各层入口的登记，包括 [Backend](./src/backend/index.ts)、[CLI](./src/cli/index.ts)、[Renderer](./src/renderer/index.ts) 和 [Shared](./src/shared/index.ts)。
- [`src/shared/definitions`](./src/shared/definitions) 下的全部合同与常量。
- [Renderer 中英文文案表](./src/renderer/features/localization/messages.ts)。

## 验证

插件包内的 `typecheck` 和 `test` 分别检查四层源码及开发数据源。仓库根目录的 `pnpm run smoke:plugin:base:artifact` 构建插件并在隔离环境验证磁盘加载、迁移与启停、卸载重装。文档操作经过真实 Workspace 的用例见[文档生命周期集成测试](../__tests__/baseDocument.sqlite.integration.test.ts)。
