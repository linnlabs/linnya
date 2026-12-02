# 插件增量 CI

在任意开发分支运行 `pnpm run ci:quick`。默认从当前分支与 `origin/main` 的共同祖先比较到工作副本，包含尚未提交的文件。`--base <ref>` 可以指定其他集成目标，`--list` 只显示文件、受影响的 workspace 包和选中的任务。PR 使用目标分支的实际 SHA 与本次测试的合并检出。

| 变更范围 | 本地快速检查 | PR 额外验证 |
| --- | --- | --- |
| 仅一个已登记插件的 `src/`、`resources/`，且 pnpm 包图中没有其他消费者 | 插件边界、类型、业务及相关 Host 集成用例。Slides、Knowledge 验收隔离产物，Decision 运行开发构建 | 完整公共架构和供应链门禁 |
| 满足上述条件的 Canvas 改动 | Host 集成，以及现有 Canvas 回归的 macOS 步骤，包括实际 Worker、像素、绘制和隔离产物 | 公共架构门禁及完整 Linux、macOS、Windows Canvas 矩阵 |
| 公共 schemas、Host 合同、清单、配置、多个插件、未登记插件或无差异 | 本地 CI 预检：全仓 lint 与架构门禁、公共包和插件检查、依赖了改动文件的公共测试（见[本地 CI 预检](../local-ci/README.md#预检)） | 完整公共检查、平台构建、Canvas 矩阵及对话界面回归 |

本地 owner 命令在当前工作目录执行。预检和 Canvas 回归会使用独立临时检出，带入 Git 可见的工作副本，重新生成依赖与探针产物。合入和推送 `main` 使用 `pnpm run ci:local` 的干净提交回执。

单插件 PR 由公共架构任务执行全仓 ESLint 和三项边界检查（Agent 包、插件表、Host 插件 ID）。插件任务执行类型、业务、产物及 Host 用例，汇总门要求所有选中的任务通过。Canvas 专属矩阵负责结构、格式、绘制与像素验证。本地 `ci:quick` 会执行相应的源码 lint 和三项边界检查。

新增插件时在[门禁声明](./definitions/pluginCiGates.ts)登记该插件的构建或产物入口、包外 Host 用例以及专属回归（如有）。公共包的影响范围来自 pnpm 的反向依赖图。直接读取插件资源、按约定加载插件的 Host 用例须由 owner 随变更维护。各分支吸收同一公共提交即可复用。[PR 工作流](../../../../.github/workflows/pull-request.yml)
