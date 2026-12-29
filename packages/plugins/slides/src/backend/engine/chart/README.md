# Chart compilation

本模块负责 generated Chart 的跨端控制和原生 PPTX 编译，不做页面自动布局、模板选择或图表数据推断。
返回 [engine 总览](../README.md)。

## 单一合同与边界

- 作者字段唯一类型是 [flexComposeContract](../../../shared/flexComposeContract.ts) 的 `LayoutChartControls`、
  `LayoutChartSeriesInput` 与 `LayoutChartStyle`；数据继续使用 categories/series，不引入 dataset/encode。
- [chartParsers](../../codegen/compose/inputParsers/chartParsers.ts) 负责字段族和组合准入：轴范围、系列长度、
  柱堆叠、显式次轴、标签内容与图表族的约束。Direct 和 Flex 使用同一校验，不能只靠类型检查接纳数值关系。
- 颜色沿用 shared visual colorContract；数字格式的准入与 ECharts 文本输出共用
  [`@app/schemas/chart-number-format`](../../../../../../schemas/src/chart-number-format.ts)，不支持完整 Excel 日期/科学计数/条件格式语言。
- 作者字段表、单位、限制见 [Skill Chart 合同](../../../../resources/skills/slides-design/references/syntax.md#9-chart)，
  可执行原子示例见 [chart-controls.js](../../../../resources/skills/slides-design/references/examples/chart-controls.js)。
  d.ts 由 codegen 生成，不手改。

## 职责

| 文件 | 职责 |
|---|---|
| `chartOptions.ts` | 预设/内部 options → 公开语义覆盖。导出与 generated RenderModel 共用；无预设时字号沿用 shared 默认，显式字号优先 |
| `resolveGeneratedChartData.ts` | 统一类目、方向、系列原序、轴与配色，供生成稿预览、布局和原生写入使用 |
| `chartPptx.ts` | 以“图表族 + 主/次轴”分组，写原生图表及内嵌工作簿，收集 marker 和逐系列物化计划 |
| `applyChartPptxStyles.ts` | sanitizer 阶段通过 slide marker → relationship → chart part，写系列样式、单点颜色、标签和顺序 |
| `materializeChartWorkbook.ts` | 沿 chart 的 externalData 关系定位内嵌工作簿，按实际列序物化表头、类目、数值和有效表范围 |
| `resolveGeneratedChartLayout.ts` | 将最终选项投影为 shared 布局输入，供 RenderModel 与 PPTX 使用 |
| `applyChartPptxLayout.ts` | 物化共享 inner plot / 原生图例的 manualLayout，保留原生图表与数据 |

生成稿只接收一列有序类目。柱、线、面积和组合图共享类目轴，雷达图按类目安排各方向，饼环按类目安排扇区。
`scatter` 在每个类目上放圆点，数值样式的类目也按文本保留。PowerPoint 原生 XY 会把首系列消费为 X，
因此原生载体用带圆点、无连线的折线图。图型面板显示折线图，所有业务系列和标签仍可编辑。
不要按字符串内容猜测数值 X，也不要在工作簿里添加虚构的辅助列。图片导出仍从相同的散点预览生成。

同类型同轴的系列保持一个 chart group，否则簇状柱、堆叠和图例语义会改变。组合图不按“折线=右轴”推断，
右轴必须显式声明，且不能继承左轴单位/范围/标题。系列重排只用于原生 group，`c:order` 保留作者顺序。

横向条形（`bar` + `barDir=bar`）的作者顺序就是从上往下的阅读顺序。正式物化阶段将类目轴
`orientation` 设为 `maxMin`，值轴 `crosses` 设为 `max`、`tickLblPos` 设为 `nextTo`，让值轴和标签留在底部；仅修改已有节点，
`crosses` / `crossesAt` 保持互斥及 ECMA-376 顺序。PptxGenJS 4.0.1 的轴类型未开放这两个值，
不通过断言扩宽 SDK 选项。普通、堆叠、百分比堆叠和逐系列样式共用此路径，工作簿、缓存与
`c:order` 均保留作者顺序。原生图例没有独立的顺序字段，不能伪造 `legendEntry` 顺序控制；
轴反向后的 Office 实际图例顺序仍须在 PowerPoint 验收。

PptxGenJS 4.0.1 的 multi API 第二参数必须留空，options 在第三参数；空数组会吞掉 options。
仓库现有 pnpm patch 补了这个实际存在的类型重载，没有更改 SDK 图表运行时或绕过 TypeScript。

SDK 生成的单工作表保留原有结构。4.0.1 会把数值零写成空白、替换表头里的 X-Axis，并在表范围末尾附加单引号。
每张原生图表都要进入正式物化计划，工作簿数值取分组后的原始数据，百分比堆叠也保留原值。成品升级策略见
[presentationPptxArtifact](../../features/presentationPptxArtifact/README.md)。

细粒度样式只补 SDK 无法表达的 `c:ser` / `c:dPt` / `c:dLbls`，不重建图表或数据工作簿。
marker 和 series 索引必须唯一命中，否则编译失败，不能输出缺少承诺样式的成功产物。
饼/环逐点标签会覆盖系列标签，覆盖时必须同时更新两层；新增 XML 子节点遵守 OOXML 顺序。
图表的 patch plan 与已有 Paint、Formula 计划共同由 sanitizer 编排，不引入通用 OOXML 插件框架。

## 预览与承诺

generated RenderModel 直接来自 DeckSpec，经 ECharts 绘图；轴、标签、series 样式和数据共用事实。
普通柱、条、折线以及最多 8 类的饼/环使用 [共享布局](../../../shared/chartLayout/README.md)，
两端显式消费同一绘图区与图例边界，不再各自按固定百分比或自动布局确定 plot。
不为自动数值轴补写 min/max/majorUnit；作者显式轴控制继续两端一致。
mapper 必须逐字段投影 `RenderChartSeries`，不能展开整个 DeckSpec series：作者/原生导出使用的
`labels` 不属于 RenderModel。新增轴步长、旋转、次轴、系列线型/点型/单点颜色或标签内容时，
必须同步 `renderModelCodec` 的闭合字段与值校验；类型允许但 worker 拒绝同样属于合同缺陷，
不能通过删除合法控制、跳过 codec 或改为图片规避。
series、axis 和 dataLabels 的 validator 字段集合对正式 TypeScript 合同作穷尽检查，新增字段
遗漏运行时校验会直接阻断类型门禁；准入仍逐字段检查值，不能仅凭穷尽的 key 列表恢复类型。
百分比堆叠只改变柱高，标签仍为原值；饼/环 percentage 标签先计算占比，百分号格式再负责显示。
柱图的 gapWidth 是簇间距与柱宽之比，overlap 控制簇内重叠。预览按柱系列数换算为
ECharts 的槽宽留白，折线不占柱槽；堆叠按一个槽位计算。未显式给 gap 时沿用
PptxGenJS 的普通柱 150、堆叠柱 50；显式 gap 150 的堆叠柱宽占类目槽 40%。
组合图的主/次轴分别计算柱簇；预览为次轴柱建立隐藏类目轴，不能把另一轴柱数计入簇宽。
字体、字号、绘图区底色、线宽等所有像素属性进入 [图表资源缓存身份](../../../renderer/features/renderChartResources/README.md)。

默认 PPTX 保留原生 chart 与可编辑数据，不改成 SVG/形状或图片；用户选择图表转图片时继续走既有导出链。
ECharts 与 Office 的排版不保证像素级一致。`PptxReader` 当前只识别 imported chart 容器，
本次不新增外部图表的完整数据/轴回读能力，不能把 generated 原生导出测试称作完整 import round-trip。

## 验证

- `backend/__tests__/chart-category-data.integration.test.ts` 从真实源码检查点图的两种声明、全部系列、类目、原生缓存、列引用和实际单元格。其余七种图还核对数值零和工作簿范围。
- `backend/persistence/slidesPluginMigrations.test.ts` 在旧库重开后验证首次读取、失败重试和同一修订复用。

- `backend/__tests__/codegenFirstExamples.test.ts`：真实 sandbox → DeckSpec → ECharts SVG 与 PPTX XML/工作簿；
  组合分组、右轴隔离、原始顺序、单点颜色、逐系列标签、百分比、无效组合。
- `backend/__tests__/render-model-mapping-chart-table.test.ts` 与 `renderer/.../echartsMapper.test.ts`：既有图表回归。
- `backend/__tests__/chart-layout.integration.test.ts`：共享 plot/legend 的预览实际几何与原生 manualLayout，
  自动轴不固定、显式轴保留、四侧图例、多行图例与紧凑轴标题。
- `backend/__tests__/chart-horizontal-bar.integration.test.ts`：横向轴方向与底部交叉点、XML 节点顺序、
  原始缓存及工作簿顺序、样式补丁与堆叠路径、预览阅读顺序及类目/端点标签边界；其他图表轴不变。
- `renderer/.../echartsBarSpacing.integration.test.ts`：实际柱宽比例与重叠间距，包含堆叠和柱线组合。
- 图表资源 registry 测试：编辑颜色/线宽/背景后重绘，移动时复用，不返回旧像素。
- `smoke:raster-worker` 另覆盖真实 deck.js 折线、百分比堆叠柱与双系列等距点图 → generated RenderModel →
  backend/preload 严格 admission → ECharts PNG，检查尺寸和系列可见像素。
- 类型检查、生成 d.ts、Skill gate、Slides 全量测试和插件构建。实际 Office 字体/标签排版使用 [开发用 PowerPoint 对照工具](../../../../dev/powerpoint/README.md) 生成并排图、结构指标和差异报告后人工确认；真实驱动须在沙箱外验证。
