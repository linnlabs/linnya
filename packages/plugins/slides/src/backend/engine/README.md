# Slides Backend Engine

`backend/engine` 是 Slides 后端的纯业务引擎层，负责把已编译的 `DeckSpec` 转换为 PPTX、解析 PPTX 读模型、派生 preview/render-model、执行 patch 与质量诊断。它不负责让 Agent 自动设计页面；generated deck 的布局由 `backend/codegen` 编译 deck.js scene graph 并通过 Flex/Yoga 产生显式几何。

engine 不负责 workspace 节点生命周期、数据库、IPC、工具上下文、renderer UI 或 Agent prompt。这些流程由 `backend/coordinator` 与 backend features 装配。

## 文档树

```text
backend/engine/
├── core.ts                    # coordinator/codegen 装配所需的窄入口
├── types.ts                   # engine adapter、port、执行上下文类型
├── DeckAssembler.ts           # Host / in-process：同源文本准备与 PPTX 编译
├── PreparedDeckAssembler.ts   # Worker：准备完成的 DTO -> PPTX Buffer
├── StructuredCompiler.ts      # structured slide -> PPTX
├── FreeformCompiler.ts        # Host / in-process freeform deck 入口
├── FreeformPptxCompiler.ts    # Worker：freeform slide 与缩字标量 -> PPTX
├── assets/                    # 图片来源解析、预取和写入前归一化
├── chart/                     # 图表公开控制、原生系列分组与细粒度样式物化
├── coordinator/               # engine 内 query、导入稿 patch、生成校验
├── deck/                      # 默认 DeckSpec builder
├── execution/                 # engine 执行 adapter
├── parser/                    # PPTX 读取、canonical、preview、render-model 派生
├── patch/                     # PatchCompiler、patch plan、OOXML patch editor
├── pptx/                      # PPTX 包级清洗、主题字体补全和结构校验
├── quality/                   # LayoutLint、AestheticLint、QualityGate、空间分析
├── shape/                     # ShapeGeometry -> PptxGenJS adapter
├── table/                     # 生成表格固有尺寸、合并占位与跨端格线
├── shared/                    # engine 内跨子模块共享纯算法
├── svgGraphic/                # SVG Graphic admission、canonicalization 与 PPTX 语义
├── mathFormula/               # 受控公式 compiler、MathJax SVG/OMML 双投影与 PPTX patch
├── text/                      # 文本测量、render-model text layout、PPTX text options
└── visual/                    # Paint 编译适配、typed OOXML patch plan 与视觉默认值
```

## 主链路

生成与导出：

```text
deck.js
  -> backend/codegen Flex/Yoga compiler
  -> DeckSpec（所有元素已有显式几何）
  -> presentationBuildExecution 准备自包含资产 DTO
  -> Host 同源形状文字布局 -> 缩字标量 DTO
  -> build Worker 内 PreparedDeckAssembler
  -> StructuredCompiler / FreeformPptxCompiler
  -> pptx sanitizer / validator
  -> transferable ArrayBuffer -> Buffer
```

读取与预览：

```text
PPTX Buffer
  -> parser/PptxReader
  -> PresentationInfo
  -> CanonicalBuilder / PreviewMapper / RenderModelMapper
  -> coordinator query runtime 或 renderer
```

质量诊断：

```text
PresentationInfo 或 RenderModel
  -> LayoutLint / AestheticLint / HeuristicLint
  -> inspect feedback: buildStatus + findings
```

## 已废弃的自动布局边界

早期 `PageComposer -> grammar/topology/solver -> RepairLoop` 自动布局链已经退役并删除。原因是它与 deck.js 源码真相并存，既无法稳定复现 Agent 设计，也会在修复时改写源码语义。当前只有两类布局事实：

- deck.js 的 Flex/Yoga 编译结果；
- 导入 PPTX 后解析得到的既有几何。

不要在 engine 恢复 `autoLayout`、grammar、topology、solver 或自动 repair。新的 Agent 设计能力进入 codegen DSL/Skill；诊断能力进入 `quality/`，再由 Agent 修改 deck.js。

## 边界与依赖

| 允许 | 禁止 |
|---|---|
| 依赖 `@plugin/slides/shared` 的 DTO、schema、常量和纯规则 | import renderer、Vue、DOM UI 或 Pinia store |
| 依赖平台 text measurement、font resolution 等 port | 直接操作 workspace 节点、数据库或 IPC |
| 通过 `core.ts` 暴露稳定、窄小的装配能力 | 新增大而全 barrel 或恢复已退役自动布局接口 |
| 输出 `Buffer` 或 shared DTO 给上层 runtime | 在 engine 内持久化 presentation 状态 |

## 开发规范

- structured、freeform、mixed 三条导出路径共同调用 `pptx/initializePptxDocument.ts`，统一写入 layout、title 和声明主题字体。
- `PptxPackageSanitizer` 对导入稿保持作者原样：run 语言标记（`markEastAsianRunLanguage`）只由生成稿路径（`StructuredCompiler`、`FreeformCompiler`、`PreparedDeckAssembler`）打开，`PatchCompiler` 不打开；新增生成稿入口时同步打开，导入稿路径不得为了统一而打开。
- 清理器逐个处理 slide、notes、layout 和 master。编号、缩字、填充、公式、图表和东亚语言在同一棵页面 DOM 上按顺序更新，脏页最后写回一次。每页的图表和 SVG 共享该页的关系表，兜底图写完才按最终字节合并媒体。
- 新稿的渐变通过 Paint plan 写入。旧渐变兼容步骤仅对可能含旧标记的页面解析 XML。带数字字符引用或文档类型声明的页面交由原解析器识别，保留历史形状的原生渐变。
- 对象编号（`cNvPr/@id`）同样分两路，实现在 `pptx/objectIds.ts`：生成稿路径（同上三个入口）打开 `renumberObjectIds`，把每个 part 重排成 1..n；`PatchCompiler` 不打开，导入稿保持作者原有编号，只给同一 part 内冲突或缺失的对象分配最大编号之后的新编号（`mc:Fallback` 与 `mc:Choice` 同号合法，不算冲突）。连接线（`a:stCxn`/`a:endCxn`）、动画（`p:spTgt`/`p:bldP` 的 `spid`）和批注锚点都按编号引用形状，导入稿重排会让它们指向别的形状。被改号的对象若属于同一整块（如粘贴来的组），块内连接线端点随之改写；块外引用（含 `p:timing`）无法判断指向哪个同号对象，不改。新增生成稿入口时同步打开，导入稿路径不得为了统一而打开。
- 三个生成稿入口通过 CJS 写入器取得内存中的 JSZip，完成补丁后归档一次。写入器按扩展名与图片数据共享普通位图，保留各张图片的 relationship、裁切和位置。Worker 直接读取已校验的物化 DTO；普通位图优先读取 3 KiB 文件头，尺寸标记较晚（例如长 EXIF）时再读取完整数据。SVG 的 PNG 占位须分别保留到兜底图替换完成，再由 `pptx/dedupePptxMedia.ts` 按最终字节与扩展名合并。导入稿由 `PatchCompiler` 读取已有归档，保持作者媒体结构。
- 外阴影的 pt 直角偏移 → 极坐标、dist/dir/alpha 缺省与 `a:outerShdw` 构造只有 `visual/outerShadow.ts` 一份：PptxGenJS 属性（`mapShapeShadowToProps`）、导入稿 patch（`PatchXmlEditor`）和文字效果补丁（`pptxPaintPostProcessor`）都从这里取值，不在调用点各算一遍。
- 文字效果只写 `opacity` 时，`pptxPaintPostProcessor` 保留 run 原有的纯色（sRGB 或主题色）并写 alpha。run 没有显式纯色填充时，颜色可能继承自段落、lstStyle、占位符或形状样式（如深色形状上的 `lt1`），不猜颜色：填充原样保留、不写 alpha，并经 `onWarning` 报告 `text_opacity_not_written`（`PreparedDeckAssembler` 转给 `logger.warn`；Worker 写内部 stderr，进程内走 `Logger`）。生成链路的 run 总带 sRGB，这条分支只在异常输入时出现。
- PPTX 页面尺寸只消费 shared 已规范化的 `SlideLayout`。preset 保持原生 layout 名称；自定义尺寸按 EMU
  生成稳定名称并在创建任何 slide/master 前调用 PptxGenJS `defineLayout()`。禁止在 compiler 内另算比例或比较浮点宽高。
- PPTX 主题字体来自 `DeckSpec.theme.fonts`；本机 `resolvedFamily` 只服务测量和预览。
- 新 Paint 字段先改 [`../../../docs/visual-paint-contract.md`](../../../docs/visual-paint-contract.md) 的 shared 合同，再接 compiler、parser、render-model 和 renderer。
- 新形状轮廓先改 shared `shapeGeometry`，再同步 backend shape、parser、RenderModel、Konva、Skill 和 E2E；未知 geometry 禁止降级为 rect。
- 新 SVG Graphic 语义先改 shared `svgGraphic`，再由 `svgGraphic/` 唯一 admission 产出 canonical bytes。
- 新公式语义先改 shared `mathFormula`；`mathFormula/` 必须从同一 canonical IR 产生 MathML/MathJax path SVG 与原生 OMML，inline 断行继续由 shared `textLayout` 唯一负责。
- 图片和 SVG Graphic 的 `cover` / `contain` 比例几何，以及图片的作者裁剪 `crop` 与焦点 `focus`，统一由 shared `render-geometry/imageGeometry.ts` 计算；PPTX 侧从已物化图片字节或 SVG viewBox 读取原始尺寸并转换为 `srcRect` 与图片框，禁止把目标框尺寸重复作为原图尺寸传给 PptxGenJS。未写 fitMode 的图片与画布一致按 contain 导出。导入 PPTX 时 `a:srcRect` 原样读成 `crop`、按 stretch 撑满 frame，不再推断为居中 cover。
- 生产 PPTX 编译只能经 `features/presentationBuildExecution` 进入 build Worker；Worker DTO 禁止携带未解析文件路径。
- 新文本布局语义先改 shared `textLayout`，engine 只负责技术适配与测量接线。
- 图表控制先改 shared authoring 类型与 inputParsers，再接 [`chart/`](./chart/README.md)、RenderModel 和 ECharts；
  不为逐系列样式拆分原生图表组，不在 renderer 猜测系列所属坐标轴。
- 新 PPTX 读字段放 `parser/xml/`，并按需贯通 `PresentationInfo`、canonical 与 render-model。
- 新 quality 规则放 `quality/`，消费 shared DTO 或明确 lint input，不直接读取 PPTX zip。

## 测试入口

- engine 主测试：`packages/plugins/slides/src/backend/__tests__/*.test.ts`
- parser render-model：`packages/plugins/slides/src/backend/engine/parser/render-model/**/*.test.ts`
- patch：`packages/plugins/slides/src/backend/engine/patch/__tests__/*.test.ts`
- pptx 包处理：`packages/plugins/slides/src/backend/engine/pptx/__tests__/*.test.ts`
- text、visual、SVG：对应子目录 `*.test.ts`
- 插件全量：`pnpm run test:plugin:slides`


画布和 PPTX 共用 `assets/rasterImageDimensions.ts` 解析位图头。画布通过 `imageNaturalSize.ts` 异步取字节；`imageSizing.ts` 的同步文件读取与 PPTX 适配仅供构建 Worker 使用，避免后端入口为读取尺寸引入同步文件依赖。

图片的 fit/crop/focus、透明度、圆形遮罩、阴影、旋转和翻转统一由 `assets/pptxImageProps.ts` 投影；编译器只提供最终位置。PptxGenJS 由 `pptx/createPptxDocument.cjs` 明确消费安装包的官方 `require` 导出，规避 tsx 对 `.es.js` 的互操作差异，不维护嵌套 default 的兼容猜测。

Freeform 坐标计算统一消费 `shared/freeformTransform.ts`。PPTX 编译路径通过组边界投影保留既存的三位小数量化时点；文本测量和 patch 路径继续保留输入精度，不能把导出量化施加到它们。

### 生成页文字与形状

两种页面共用文字框与形状的原生写入、形状内文缩放和段落转换。文字框底与边框属于原生文本对象，预览、取样和导出均与字形效果分开处理。形状内文支持普通文字片段，不接受行内公式。
