# `quality/aesthetic/` —— AestheticLint 子模块

> 上层入口：[`../AestheticLint.ts`](../AestheticLint.ts)（按诊断顺序编排规则）。
> 包级边界与测试入口见 [`../../../../../README.md`](../../../../../README.md)。

`AestheticLint` 在 LayoutLint 之上叠加"审美维度"检查（包含字体族替换与实际 face 样式核对、既有 Tier-1 规则、重复检测与可复算指标）。
本目录把历史上的单体类按职责拆成高内聚子模块，主类只剩调度与 re-export。

```
quality/AestheticLint.ts        ← 薄编排 + 类型 re-export
quality/aesthetic/
├── types.ts                    ← codes / issues / report / metrics
├── thresholds.ts               ← 所有阈值常量（单一真源）
├── elementUtils.ts             ← abbreviateLabel / clusterByGranularity / r3
├── colorSampling.ts            ← samplePageChromaticColors / pickPrimaryHue
├── textBackdrop.ts             ← 文字底下实际颜色的逐点取样（供对比度规则）
├── textContrast.ts             ← 对比度规则与底图渲染规划
├── chartReadability.ts         ← 图表身份与标签容量规则（纯函数）
├── compositionRules.ts         ← 文本密度、层级、元素数与视觉锚点
├── spacingRules.ts             ← 留白平衡、正文空档与贴边
├── fontSizeRules.ts            ← 字号下限（含表格）与字号层级
├── fontFamilyRules.ts          ← 字体族一致性、替换、交付与样式
├── paletteRules.ts             ← 单页色相簇与全稿主色漂移
├── imageRules.ts               ← 图片拉伸与有效分辨率
├── functions/                  ← contentGaps、fontSizes、fontUsage、imageGeometry
├── directionRules.ts           ← theme.direction 贯彻检查（背景 / 字体 / 颜色）
├── repetition.ts               ← analyzeSlideRepetition + computeLongestRun
└── metrics.ts                  ← computeMetrics
```

## 模块边界（单一职责）

| 模块 | 职责 | 不允许 |
|------|------|--------|
| `types.ts` | 类型契约：`AestheticLintCode` / `AestheticLintIssue` / `AestheticLintReport` / `AestheticLintMetrics` / `SlideRepetitionPair` | 任何业务逻辑 / 阈值常量 |
| `thresholds.ts` | 所有 lint 用到的阈值常量（带单位 + 经验来源 + 调高/调低影响注释） | 任何函数 / 类 |
| `elementUtils.ts` | 与"元素几何 / 文本"相关的纯工具：`abbreviateLabel` / `clusterByGranularity` / `r3` | 任何 lint code 判定逻辑 |
| `colorSampling.ts` | 把 slide 元素采样成 `ChromaticSample[]` + 提取主色 hue | lint issue 生成 |
| `textBackdrop.ts` | 沿最终字行取样：能算的按绘制顺序叠色；落在照片、图表上的点标为“要读底图”，交来底图时在字形带上求平均色；并给出最上层的层 | 阈值判定、猜照片或图表的像素 |
| `textContrast.ts` | `lintTextContrast` 判定对比度并组 evidence；`planTextBackdropRenders` 列出哪些文字要画底图、哪些共用一张 | 调渲染、I/O |
| `chartReadability.ts` | 从最终图例、轴和标签事实判断身份缺失与明显容量不足 | 标题语义猜测、完整 series data、I/O |
| `directionRules.ts` | 生成稿声明 `theme.direction` 时，对照整页底色、字体与彩色是否还在声明里；`AestheticLintOptions.direction` 为空时不运行 | 评价方向本身、读取方向池 |
| `compositionRules.ts`、`spacingRules.ts`、`fontSizeRules.ts`、`imageRules.ts` | 逐页检查并生成诊断，规则只消费本页的事实 | 跨页累积、I/O |
| `fontFamilyRules.ts`、`paletteRules.ts` | 按全稿检查字体。颜色规则复用编排层的一次采样，逐页判定色相多样性，全稿判定主色漂移 | 在规则间共享可变状态、I/O |
| `functions/` | 计算正文区空档、缩放字号、各书写系统的字体使用和裁剪后图片几何 | 生成诊断 |
| `repetition.ts` | 相邻页结构 + 文本指纹比对，输出 `slide_repetition` issues + `SlideRepetitionPair[]` | 综合评分 |
| `metrics.ts` | `computeMetrics`：统计规则命中和相邻页相似度，不生成主观总分 | 新增 lint 规则 |

## 加新 lint 规则的 checklist

1. **加 code**：在 `types.ts` 的 `AestheticLintCode` union 里加一项，写明 Tier、判定条件与误判风险（参考既有注释格式）。
2. **加阈值**：如果引入"魔法数字"，去 `thresholds.ts` 加 `export const`，**带单位 + 经验来源 + 调高/调低影响注释**——禁止裸数字。
3. **写规则**：在对应规则族中定义 `lintXxx`，需要独立计算的事实放在 `functions/`。同一规则族的不同检查可以在编排中隔开，保留诊断顺序。
4. **挂主流程**：在 `../AestheticLint.ts` 的 `lint()` 中按"page-level → deck-level → repetition → metrics"的顺序挂上。
5. **加测试**：在 `packages/plugins/slides/src/backend/__tests__/aesthetic-lint.test.ts` 加边界 case（最小输入 / 阈值临界 / full-bleed 豁免等），测试直接 import 所属 engine 模块。

## 设计纪律

- **规则之间不共享状态**：唯一例外是 `samplePageChromaticColors` 的结果，由主类计算一次后同时传给 `lintPaletteDiversity` 和 `pickPrimaryHue`，避免重复采样。
- **规则不回调主类的方法**：所有依赖（`abbreviateLabel`、`clusterByGranularity`、阈值）通过 `import` 拿到。
- **不生成综合分**：不同规则维度不可加权成可靠的设计质量结论；消费者读取具体 code、evidence 与 metrics。
- **不重新解析字体**：run 级字体规则只读取上游平台字体服务写入的 requested/resolved family、script、resolution 与真实 face 样式。Latin/CJK 分开统计；family substitution、unresolved 与 style substitution 分开提示；缺少正式解析事实时宁可跳过，不用元素级回退字符串猜。
- **图表标签容量使用旋转事实**：`renderModelToLintInfo` 把最终类目轴角度投影到窄 `chartInfo`，未声明时为 0 度。`chartReadability` 按相邻旋转文字矩形沿类目轴的分离距离估计间距，横轴与竖轴共用规则；不能把旋转后的外接框重叠等同于文字相交。类目轴 finding 保留角度证据，外置数据标签合同不变。字号宽度和绘图区跨度仍是估算，因此保持 medium confidence 和现有容量余量，不把未命中视为完整标签或 Office 像素验收。
- **对比度只判压在东西上的字**：`lintTextContrast` 按 `textBackdrop` 逐点取样，页面底只在半透明形状下面参与叠色（取 `SlideInfo.backgroundPaint`）；一个点都没压在形状、图片或背景图上的文字不判，范围与早先“包含文字的形状”规则一致。照片、图表等像素未知的层不猜颜色：inspection 按 `planTextBackdropRenders` 画出文字下方各层的底图，经 `AestheticLintOptions.textBackdrops` 交进来再读像素；没交底图（规划之外的调用方、资源读不到、宿主不能渲染）时这些点不判。组合里的文字不规划底图：组内层序与页面顶层不在同一坐标系。

旋转容量回归见 [`chart-label-capacity.test.ts`](../../../__tests__/chart-label-capacity.test.ts)：覆盖 generated mapper → lint → strict finding，以及无 I/O 的 ECharts SVG 标签输出。

## 关联模块

- [`../HeuristicLint.ts`](../HeuristicLint.ts)：Tier-2 启发式（probable-title / data-page-source / paragraph-too-long / title-question），独立类，输出复用 `AestheticLintIssue`。
- `packages/plugins/slides/src/backend/tools/inspectFeedback/diagnostics.ts`：把 issue 渲染给 AI / 用户，并通过包内相对模块消费本模块。
