# 按改动运行前端快速验收

在仓库根目录运行 `pnpm -s test:frontend:e2e --changed --list`，先看共同祖先、选择原因和场景名。去掉 `--list` 后，入口按清单顺序串行运行选中的场景。使用隐藏窗口和合成数据，结果与退出码见[前端验收清单](../README.md#选套件和重跑)。

macOS 的[全量本地 CI](../../development/features/local-ci/README.md#前端快速验收)默认在干净检出中按同一套规则选场景，只看已提交的改动。构建前固定场景 ID，工作流和隔离重跑结束后再串行执行，不复用上次的前端结果。`ci:quick`、`ci:local --changed`、定向检查、`--working-copy` 和 `--in-place` 不启动这组场景。发布前用 `pnpm -s test:frontend:e2e --suite full` 单独跑完整套件。

## 选择规则

入口复用[插件增量检查的 Git 差异读取](../../development/orchestration/readWorkingCopyChanges.ts)，从 `origin/main` 和 `HEAD` 的共同祖先比较到工作副本。包含已提交、暂存、未暂存和 Git 未忽略的新文件。移动文件时原路径和新路径都参与判断。本地缺少参照或没有共同祖先时会报错。

- 单插件改动只选关联的快速场景。多个插件取并集，跨插件场景只运行一次。Decision 原型没有默认装配，命中时会说明暂缺快速场景。
- 共用 Renderer、Renderer UI、Host 插件合同、Renderer SDK、插件公共文件、探针或套件自身改动会选中全部快速场景。直接改验收脚本也会选中使用它的快速场景。
- 文档目录和 Markdown 说明不触发验收。插件资源里的 Skill 和模板是运行时输入。空差异、纯文档或没有关联场景时，命令说明原因并成功退出，不构建、不启动探针、不写截图。
- `--changed` 只用于快速套件，不能与 `--plugin`、`--case`、`--suite full` 或 `--update-baseline` 合用。

## 登记和防漏

唯一的映射在[场景定义](./definitions/scenarios.mjs)。`quickPaths` 声明公共路径和例外。每个快速场景的 `plugins` 列出关联的插件目录名，手动筛选也读取这个字段。仅由共用改动或自身脚本触发的核心场景使用空插件列表和 `sharedOnly`。

新增插件时同时为它登记快速场景。新增业务验收脚本时在快速或完整清单登记。生成计划时检查实际目录和脚本，漏登记会报告具体名称。提交前用 `pnpm exec vitest run scripts/e2e/frontend-suite/plan.test.mjs` 检查。

## 首次确认平台基线

用户本人在目标平台的交互终端运行 `pnpm -s test:frontend:e2e --suite quick --update-baseline`。按终端路径打开每张候选图，检查排版、内容和已有差异。确认全部符合预期后输入 `UPDATE`，有疑问就取消。随后不带更新参数重跑快速套件。按改动运行只读基线，缺图会报告失败，不能代替首次确认。存放位置及比较方法见[关键画面与基线](../README.md#关键画面与基线)。
