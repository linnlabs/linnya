# Renderer 统一性能观测层

本目录是 Linnya Renderer 统一性能观测与预算对照的唯一 owner，只提供薄约定与只读收集口：

- **不做**任务调度、动效让路或自动降级；
- **不做**正式版常驻采集或远程上报；
- 编辑器域既有的 20 个 `window.__*_PERF__` 留待编辑器收缩批次一并迁移，不在此处双读或提前改写。

## 1. 启用边界

收集口仅在以下两种运行模式打开：

1. **开发模式**：`import.meta.env.DEV === true`；
2. **探针模式**：主进程在 `LINNYA_PROBE_WINDOW`（桌面探针与生产静态前端独立探针）或 `LINNYA_PERF_OBSERVABILITY=1` 下传入 `--linnya-perf-observability`，由 preload 暴露只读标志 `window.electronAPI.perfObservabilityEnabled === true`。

正常生产环境下 `isPerfObservabilityEnabled()` 返回 `false`：不挂载 `window.__LINNYA_PERF__`，不保留内存采样历史，不安装 `PerformanceObserver`，写入口立即空返回。

## 2. `performance.mark` / `performance.measure` 命名约定

所有标记与测量名称严格遵循三段格式，写清“谁、哪一步”：

```text
linnya:<owner>:<step>
```

| 段 | 规则 | 示例 |
| --- | --- | --- |
| 命名空间 | 固定 `linnya` | `linnya` |
| `<owner>`（谁） | Host 域：`^[a-z][a-z0-9-]*$`；插件：`plugin.<pluginId>` | `startup`、`surface-prep`、`conversation`、`plugin.canvas`、`plugin.slides` |
| `<step>`（哪一步） | `^[a-z][a-z0-9.-]*$`（不含首尾 `.` 或连续 `..`） | `theme-applied`、`to-first-paint`、`prepare.canvas`、`history-load.ready` |

通过 `formatPerfMarkName(owner, step)`、`markPerf`、`measurePerf` 与 `startPerfSpan` 构造，不在业务代码里拼任意格式字符串。

## 3. 单一收集口（`window.__LINNYA_PERF__`）

仅在开发与探针模式挂载，提供：

- `getSamples(filter?)` / `getLastSample(filter?)` / `getRecentSummary(limit?, filter?)` / `getPhaseSummary(filter?)`
- `getBudgets(owner?)` / `evaluateBudgets(filter?)` / `getSnapshot()` / `clear(owner?)`

非编辑器的旧全局 `window.__CONVERSATION_PERF__` 已迁至本收集口（`owner: 'conversation'`），不保留旧全局双写。

## 4. 预算归属

- **Host 预算表**：唯一真源位于 [`hostPerfBudgets.ts`](./hostPerfBudgets.ts)，只约束 Host 自己拥有的启动、表面准备、对话、布局与设置路径；入口包体字节预算仍归 `scripts/build/bundle-trace/definitions/rendererEntryBudget.mjs`。
- **插件预算表**：每个官方插件在各自包内维护预算文件，并通过 `RendererPluginContribution.performanceBudgets` 声明；Host 注册表校验每条预算的 `owner` 必须等于 `plugin.<meta.id>`，随插件注册/注销自动装配与撤销。插件运行期采样经 `@plugin/renderer/perfObservability` 窄门面上报，由宿主自动绑定 `plugin.<pluginId>` 归属。
