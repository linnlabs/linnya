# Slides Engine Quality

`engine/quality` 是 Slides 后端质量分析层，负责把 `PresentationInfo` 或由 render-model 派生的 lint 输入转成布局、审美、重复和空间关系证据。

正式诊断合同、code registry 与新规则准入要求由 [`definitions/README.md`](./definitions/README.md) 统一维护。quality 规则拥有阈值和判定，inspection/CLI 只消费通过 admission 的 finding，不得各自重建问题字段。

quality 模块不修改 deck、不修复布局、不写 PPTX。规则结果是供 Agent 或人工复核的 finding 原料，不代表设计好坏，也不能替代构建状态。只有源码、资产、编译、渲染或持久化导致文稿无法生成时，才由独立的 `PresentationBuildFailure` 表达错误。

## 文档树

```text
quality/
├── README.md                    # 本说明
├── definitions/                 # DiagnosticFinding、evidence 与 code registry
├── definitions/layoutLint.ts    # 带坐标元素、布局问题与报告类型
├── functions/                   # 节点证据、文字测量输入、行占位和碰撞几何
├── LayoutLint.ts                # 按页编排布局检查，保留类型和测量输入构造器的导出
├── boundsRules.ts               # 零尺寸与出页
├── generatedLayoutConstraints.ts # 生成稿的布局约束与父框
├── textLayoutRules.ts           # 文本、形状内文字和表格单元格的断行与溢出
├── overlapRules.ts              # 装饰线压字、元素重叠与同锚点堆叠
├── textContainerOverflow.ts     # 文字越出垫在下面的卡片或胶囊
├── AestheticLint.ts             # 审美规则编排与 aesthetic 子模块 re-export
├── HeuristicLint.ts             # probable-title、data-page-source 等启发式检查
├── SpatialAnalyzer.ts           # 元素空间关系分析
├── SpatialSemantics.ts          # overlap / containment / decorative 等空间语义分类
├── SpatialTypes.ts              # 空间关系类型定义
├── RelationGraph.ts             # 元素关系图构建
├── colorUtils.ts                # 颜色计算纯规则
├── renderModelToLintInfo.ts     # PresentationRenderModel -> lint input
└── aesthetic/
    ├── README.md                # AestheticLint 子模块说明
    ├── types.ts                 # aesthetic issue/report/metrics 类型
    ├── thresholds.ts            # aesthetic 阈值常量
    ├── elementUtils.ts          # 元素几何/文本辅助纯规则
    ├── colorSampling.ts         # 页面色彩采样
    ├── chartReadability.ts      # 图表身份与标签容量规则
    ├── compositionRules.ts      # 密度、层级、元素数量与视觉锚点
    ├── spacingRules.ts          # 留白平衡、正文空置与贴边
    ├── fontSizeRules.ts         # 字号下限与层级
    ├── fontFamilyRules.ts       # 字体族、替换、交付与字形样式
    ├── paletteRules.ts          # 单页色相与全稿主色漂移
    ├── imageRules.ts            # 图片拉伸与有效分辨率
    ├── functions/               # 正文空档、字号、字体使用和图片几何计算
    ├── directionRules.ts        # theme.direction 声明的背景、字体与颜色贯彻检查
    ├── repetition.ts            # 相邻页结构与文本重复检测
    └── metrics.ts               # 可复算的规则命中与相邻页相似度指标
```

## 架构与数据流

```text
PresentationInfo 或 LintInfo
  -> AestheticLint
       -> LayoutLint
       -> 逐页审美规则（包括 chartReadability）
       -> 全稿审美规则
       -> aesthetic/repetition
       -> aesthetic/metrics
  -> inspect feedback: buildStatus + findings
```

`LayoutLint.lint` 在每页按元素顺序检查零尺寸和越界，再依次检查生成稿约束、普通文字、表格文字、装饰线压字、文字越出容器、逐对重叠、同锚点堆叠。装饰线压字和逐对重叠共用有序节点对，但中间隔着容器检查，不能按规则文件合并输出。逐对重叠检查会把填充透明度交给空间分类，同锚点检查沿用定位关系。

越界、贴边与页边留白共用页面坐标范围。组内节点先按父组变换还原到页面。旋转矩形与选区共用中心和四角投影，椭圆按曲面极值、直线和可展开的多边形按端点判定。其余轮廓按旋转后的外框判断，不推测阴影、描边或复杂曲线的精确墨迹。先取得页面范围再扣除允许出血。零尺寸、布局约束和重叠仍用原宽高，尤其不能用旋转后外接框的面积推断遮挡。

`AestheticLint.lint` 先收集全稿布局报告，再按页执行审美规则，最后处理跨页问题与重复。inspection 先接收布局诊断，再接收审美诊断，依次生成 finding 编号。

空间关系：

```text
Slide elements
  -> RelationGraph / SpatialAnalyzer
  -> SpatialSemantics 分类
  -> LayoutLint / inspect feedback 消费
```

RenderModel 输入：

```text
PresentationRenderModel
  -> renderModelToLintInfo()
  -> LayoutLint / AestheticLint
```

## 边界与依赖

- quality 可以依赖 `@plugin/slides/shared` 的 `PresentationInfo`、render-model DTO 和稳定纯规则。
- 文本测量或字体信息如需参与规则，必须通过平台 port 或上游已经计算好的 lint input，不在 quality 内部新建测量实现。
- 独立公式用预览等比放置后的有效字号参与 `font_size_below_floor`。宽或高落入零尺寸阈值时只走 `zero_sized_renderable`，不将零空间解释为缩字。只衡量预览中的整体缩放，不推测上下标的最小笔画或 Office 最终字号。
- 字体规则只消费 run 级 `fontFamily + resolvedFontFamily + fontScript + fontResolution`：按脚本分别统计，weight/style 不算新 family，unresolved 单独形成 finding；requested/resolved family 不一致时输出 `font_family_substituted`，请求样式与 `resolvedBold/resolvedItalic` 不一致时输出 `font_style_substituted`。这些规则都禁止在 quality 内重新解析字体或退回第一 run 的原始 family 字符串猜测。
- 字体可交付性由调用方传入 `fontTarget`（生成稿取 `theme.fontTarget`，缺省 `office`；导入稿不传）。`font_not_deliverable` 只看作者声明的 family，按 `shared/fontDelivery` 的 Office 字体表判断，本机装了也照报；目标为 `office` 时，Office 字体在本机缺失造成的预览替代不报 `font_family_substituted`，避免催 Agent 换成本机专属字体。
- 字号下限由调用方传入 `readingMode`（生成稿取 `theme.reading`，缺省 `mixed`；导入稿与改稿不传）。生成稿按阅读方式分正文、图注标签（`caption`/`label`/`annotation`/`axis-label`）、脚注来源页码（`footnote`/`source`/`page-number`）三档，质量检查和设计基准共用 [阅读方式的字号规则](../../../shared/readingMode.ts)（公开入口 `@plugin/slides/shared`），以 13.333in 页宽为基准等比折算；导入稿与改稿沿用 6.5pt / 5.5pt 固定下限，不催 Agent 改作者原有字号。5pt 近不可读阈值对两者一致。
- 方向贯彻由调用方传入 `direction`（生成稿取 `theme.direction`，导入稿与未声明时不传），规则在 `aesthetic/directionRules.ts`，只对照声明与事实，不评价方向好坏：
  - `direction_background_off`（P1）：整页底色按绘制顺序叠加页面背景与覆盖 95% 以上的纯色形状（含透明度混合），与声明的背景、墨色、强调色的 ΔEOK 都超过 0.06 时报告；满版照片、背景图与半透明以上的渐变满版形状不判；渐变页面背景任一色标落在声明里即可。
  - `direction_font_undeclared`（P1）：文字 run 与表格单元格声明的字体不在 `fonts` 里时报告；Office 本地化名称（微软雅黑 / Microsoft YaHei）先归一。
  - `direction_color_off_palette`（P2）：彩色填充或文字的 OKLCH 色相与所有声明颜色相差超过 30°、ΔEOK 也超过 0.08，且全稿累计面积至少占一页的 1% 时进入复核；OKLCH 彩度低于 0.03 的灰、墨和染纸不判，同色相的深浅不算偏离。
  - `direction_color_excluded_hue`（P1）：页面底色、彩色填充或文字落进 `imagePalette.excludedHues`（OKLCH，无彩色不判）；没有取色结果时排除区是主色（第一个 OKLCH 彩度 ≥ 0.03 的强调色）对面的 150°–210°，只判彩度 ≥ 0.06 的颜色（米色、牛皮纸不算），累计面积至少占一页的 1% 时报告。
  - `direction_image_palette_missing`（P1）：有占一页 5% 以上的图片或背景图，却没声明 `imagePalette`。手绘图在这里和照片分不开，全是手绘或示意图的稿子由 Agent 声明 `unavailable: 'no_photos'`。
- 图片的 `softEdge` 只改变取景后轮廓内的透明度。对比度 lint 从实际渲染的底图取样，包含透出的页面或下层对象。分辨率、比例、碰撞与越界仍检查原取景和外框。
- 图片规则消费 RenderModel 的 `naturalSize`（生成稿由 `GeneratedPresentationRenderModelBuilder` 只读位图尺寸头后补齐，SVG 不填）：`image_aspect_distorted` 看 stretch 变形；`image_resolution_low` 按 fitMode 与 crop 估算可见区域每英寸源像素，与 1920px 宽全屏放映所需像素比较，低于 80% 报 medium-confidence warning，宽度不足 1in 的图不检查。
- `content_area_underused` 只看文字不少于 200 字的页面：排除满版背景、细线、分组容器和底部 12% 带里的页脚/页码，把正文区切成 12 条，找每条里高于页高 20% 的空档（元素之间或最后一个元素之下）；相邻条带的空档纵向交集仍够高时连成一片，宽度超过正文区三分之一就报 medium-confidence warning。文字框用实际排版高度，表格用最后一行底边。
- quality 不读取 PPTX zip，不访问 repository、workspace、IPC、renderer store。
- quality 输出 issue/report 供内部分析；`ppt_inspect` 与 Slides CLI 只投影 `buildStatus + findings`，不输出综合分、passed 或 blocker。
- generated 文本优先消费最终 `textLayout`：连续两位及以上数字若实际排成多行，`short_numeric_text_wrapped` 记录真实行数；非显式换行的段落若自动断行后末行只剩一个字素，`text_single_glyph_last_line` 记录段落与孤字。表格单元格不伪造 RenderNode，而是通过 table 节点上的窄 `tableInfo` 事实报告 `rows[row][column]`。这些规则只报告，不改文字、不重新测量、不强制不换行，也不替 Renderer 修正布局。
- generated 图表只消费 RenderModel 已解析的类别、系列、图例、坐标轴与数据标签事实：类别/系列没有可见身份通道时报告 `chart_identity_missing`；轴标签或环图外置标签所需跨度明显超过可用跨度时报告 `chart_label_capacity_exceeded`。两者均为 medium-confidence P1，必须结合 render 复核；规则不读取标题猜“价值桥/瀑布图”等作者意图，也不复制 series values。
- generated 约束规则只消费 compiler 提供的
  [`layoutConstraintEvidence`](../../../shared/generatedLayoutConstraints/README.md)：显式 flow 尺寸低于声明值
  80% 时报告 `layout_constraint_compressed`；absolute 内容越出非 slide computed 父盒超过 0.01 英寸时报告
  `descendant_outside_computed_parent`。固定高度 Frame 里的流式正文则按最终字行占位检查上下边界；命中时同一条诊断定位父 Frame 和文字源码。纯装饰 shape 不参与后者；两条规则只诊断，不改变 Yoga 默认值。
- `findings` 的 severity 只有 `warning | info`，并携带置信度、设计意图上下文、节点/源码位置证据和 remediation。裁剪、越界、重叠都不得仅凭几何规则升级成构建错误。
- `P0 / P1 / P2` 不由 lint rule 生产，而由 inspection 根据 registry 中的 remediation 与 finding 的 severity/confidence 统一派生；规则不得硬编码 Agent 展示顺序。
- benchmark/harness 只记录可复算 metrics 与 finding 数量，不按视觉规则判定 pass/fail。PPTX 构建、解析和校验各自维持明确的技术验收合同。
- aesthetic 阈值集中在 `aesthetic/thresholds.ts`，规则里不要散落裸数字。

## 开发规范

- 新布局问题在 `definitions/layoutLint.ts` 补充类型，规则放进相应规则族，纯计算放在 `functions/`，由 `LayoutLint.lint` 编排。补充最小业务用例。
- 新 aesthetic 规则先在 `aesthetic/types.ts` 定义 code，再在 `thresholds.ts` 放阈值。规则归入对应的[审美规则族](./aesthetic/README.md)，纯计算放 `aesthetic/functions/`。由 `AestheticLint.lint` 显式安排调用顺序，避免改变 finding 编号。
- 新空间关系语义优先放 `SpatialSemantics.ts`，避免多个 lint 规则各自判断 overlap 是否合理。当前分类会综合 containment、显式组件 parent、线—节点邻接、z-order、opacity、semanticRole 和面积比例；调用方必须传递已有事实，不能退化为只传 kind/box。只有非 slide 的共同 parent 且至少一方为 Shape 时才表示组件装饰关系；另一个明确例外是较低 z-order 的 Shape 完整承载 Chart，此时 Shape 是图表面板。反向层叠、部分覆盖、同页普通顶层元素和组件内的 text-text 重叠都不能因此互相豁免。
- Frame 编译后会扁平化。lint 与 inspect 都从 `authoringAncestorRefs` 派生最近的 `authoringFrameId`，独立于 render parent，空间分析保留 `svgGraphic` kind。Frame 背景与直属作者子节点按显式父子关系处理；同一可识别 Frame 中，较低层的 SVG 完整承载 Text 且两者都未旋转时归为承载关系。旋转后的轴对齐盒不能证明承载，因此不豁免。无 Frame、不同 Frame、反向层叠、部分覆盖及 text-text 仍接受原有重叠检查，不能仅凭几何相交认定是标签。
- `origin_stacking` 只聚合同锚点且无法由上述语义解释的独立内容；Group 与显式背景/装饰不参与。Shape path 的外盒可以是共用 viewBox，不能把已声明的装饰路径当成定位失败。细盒的装饰推断仅适用于 Shape，不能豁免小字号文字或窄表格。两个 Text 共用锚点不等于父子容器。
- `text_outside_container`（medium，派生 P1）：卡片、胶囊和上面的文字通常是并列的形状与文本框，文本框按内容自动长高，Frame 父框检查与 `text_overflow_risk` 都看不到“胶囊里折成两行”“正文最后一行掉出卡片”。规则在 [`textContainerOverflow.ts`](./textContainerOverflow.ts)：绘制在文字下方、有可见填充、不是细线也不是整页底的形状里，横向容得下文字内容区、且文字排版锚点（顶对齐取内容顶、居中取中线、底对齐取内容底）落在其中的，取其中最上层的一个当容器（与对比度取底色同一口径：圆柱侧面压在底面椭圆上，字在侧面上）；最终字行越出它的边就报告。行堆叠方向先扣掉半个行距（行框厚度的 1/12，单倍行距下即 0.1em），越出不到这么多时字身还在形状里；另一方向只吸收 0.01 英寸浮点误差。文字所在 Frame 的背景归 `descendant_outside_computed_parent`，这里跳过。容器是推断出来的，所以只给 medium。
- `text_contrast_low` 沿最终字行取样（每行 1/4、1/2、3/4 宽处，各取字形带的上中下三点），每点按绘制顺序找垫在字下的层并叠色：认得纯色与线性、径向渐变（含色标透明度）、半透明形状和纯色或渐变的页面底；圆、三角等按真实几何判断，不看外接框；细线、卡片边只擦过字形带时不算底。照片、图表、表格、SVG、背景图的像素算不出来：inspection 先画出只含文字下方非文字层的底图（[`textBackdropRaster.ts`](./definitions/textBackdropRaster.ts) 合同，规划在 [`aesthetic/textContrast.ts`](./aesthetic/textContrast.ts)），这些点改在每个取样格的字形带上取线性光平均色，evidence 记 `containerInference: rendered_backdrop`；没有底图时这些点不判，不猜颜色。一个点都没压在形状、图片或背景图上的文字不判。报告对比度最差的一点及低于阈值的点数。渐变取色与预览同一套几何，见 `@plugin/slides/shared/visual/paint` 的 `resolveGradientPosition`。
- 两段文字最终排版的字行相交（交叠超过行粗细四分之一）时，`element_overlap` 不受 35% 盒覆盖门槛限制；两段都是实色且字号相差不到 2.5 倍时为 high-confidence 撞字，淡字（不透明度 ≤ 0.5）或展示大字压正文仍是 medium 复核。
- 其余 `element_overlap` 仍是 medium-confidence 盒相交复核事实；例如表格压住页脚可有真实交集，但仅凭盒与 z-order 不足以证明具体字形被不透明内容遮住。它不因人工在某张图上确认遮挡而统一升级 high-confidence；规则优先级与最终可读性不能互相替代。
- 面积覆盖率等数学上有界的几何派生值必须在 `SpatialSemantics` 的生产端消除浮点越界，再进入 strict evidence schema；CLI 和 Agent 投影不得各自修正数值。
- 新规则不得增加综合评分或美学 passed 阈值；无法构建的事实进入 build-failure feature，视觉现象进入 findings。
- finding 文案应说明对象、证据、置信度、可能的设计意图和可行动线索，禁止使用“必须修复”描述启发式判断。

## 测试入口

- layout / aesthetic / heuristic：`packages/plugins/slides/src/backend/__tests__/{layout-lint,aesthetic-lint,heuristic-lint}.test.ts`
- spatial / color：`packages/plugins/slides/src/backend/__tests__/{color-utils,render-model-to-lint-info}.test.ts`
- inspect feedback：`packages/plugins/slides/src/backend/tools/inspectFeedback/**/*.test.ts`
- SVG 标签约定：`backend/codegen/__tests__/SvgGraphicExample.integration.test.ts`，验证真实示例在 lint 与空间分析两条链路的承载关系，以及反向层叠、跨 Frame 和标签碰撞等边界。
- 插件全量：`pnpm run test:plugin:slides`

Shape/Image 的 `role: background | decoration` 经 compiled 元数据进入空间诊断：越界保留 info 证据，边距与装饰碰撞不再要求修正；`bleed` 是节点级非负英寸授权，仅超出授权才产生越界 finding。未声明角色的细线只有在低透明度、位于文字后方时才豁免碰撞，前景相交继续报告。Text 的 `footnote/source/page-number` 角色不参与正文字号档位和字体族数量统计；`caption/label` 只影响字号下限的档位；`decoration` 与 Shape/Image 的装饰角色同一口径（空间诊断、越界、`bleed`），并且不参与字号档位、字体族和对比度统计，字号下限仍按正文，避免把正文标成装饰来绕过下限。

重叠分类里，下层形状完整承载上层图表、图片或 SVG 图标（卡片、圆形底座、相框）算承载关系；形状压在上层完整盖住图片不算。形状填充自带透明度（纯色 opacity 或渐变透明色标）与节点 opacity 一样算半透明叠层，覆盖下层图片或形状 80% 以上时按叠层处理。CLI finding 的 `action` 与 inspect observation 共用处置短语。
