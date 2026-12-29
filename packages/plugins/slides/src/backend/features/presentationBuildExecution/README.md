# Presentation build execution

该 feature 是 Slides 可信构建工作负载的物理执行边界。它不拥有 presentation、revision、draft、Workspace 或数据库事实；只接收严格 DTO，执行 CPU 工作并返回严格结果。

## 当前范围

当前已把 `deck.js` TypeScript typecheck、Flex/Yoga compose/layout 与 PptxGenJS PPTX 物化从 App Server / Electron Main 调用线程迁入按需复用的单一 `worker_threads` Worker。生产 coordinator 只能通过 `PresentationBuildExecutionPort` 请求可信构建；CLI 和直接构造的测试 coordinator 可显式使用 in-process adapter，因为它们不和桌面 UI 共用事件循环。App Server 的 PPTX 回读仍使用 JSZip/XML parser，这是查询能力的独立依赖，不代表物化逻辑回到入口。

作者 `deck.js` 仍由 Profiled Code Sandbox 执行；它产生的严格 JSON compose DTO 才进入可信构建 Worker。Worker 不执行作者代码。Direct compose 在 Worker 校验后保持公开输入形态；Flex compose 在 Worker 完成 Yoga 编译，App Server 通过专用可信结果读取器复验并保留 text wrap、SVG 中间态和 generated layout constraint evidence。普通 deck.js 输入不能伪造这些内部编译事实。

PPTX 物化前的数据库、Workspace、图片授权、本地图片读取与 SVG hidden-renderer fallback 仍由 coordinator 所在的 Host 侧准备；准备层只生成自包含内存 DTO。Worker 不接触路径 resolver、数据库或浏览器能力，只执行 PptxGenJS、OOXML 清理与 ZIP 编解码，并通过 transferable `ArrayBuffer` 返回结果。旧 `EngineExecutionAdapter` 仍是业务调用边界，但生产注入的 `DeckAssemblerPort` 已由本 feature 实现，不存在自动回退到 in-process PPTX 的第二条生产路径。

## 目录与责任

- `definitions/`：port、稳定内部错误和 protocol DTO。
- `functions/`：compose/layout 纯计算、request/response codec 与 artifact 路径纯函数。
- `infrastructure/`：Node Worker transport、worker entry 和测试/CLI 使用的 in-process adapter。
- `orchestration/`：单 Worker 生命周期、串行 dispatch、feature-local 有界等待和共享 runtime 装配。

## 生命周期与容量

- Worker 在第一次 typecheck、compose/layout 或 PPTX materialize 时惰性启动；队列清空后计时，空闲 5 分钟即销毁线程。退出期间到达的请求等待旧线程结束再冷启动，运行中的请求不计入空闲时间。
- 同时只执行 1 个请求，最多等待 2 个；满额立即产生 `slides.environment.build_executor_busy`，不建立全局队列。
- startup deadline 为 10 秒；typecheck 与 compose/layout deadline 为 15 秒，PPTX materialize deadline 为 60 秒。超时或 crash 会失败当前和已接纳的等待请求，不透明重放；之后新的用户请求可创建新 generation。
- 插件停用和 App shutdown 必须等待 `close()` 终止 Worker。Worker 不打开数据库、不写 Workspace，也不创建 GUI、BrowserWindow 或 App identity。

## 协议与制品

构建门禁会把完整 backend 制品复制到系统临时目录，再启动真实 Worker 执行 typecheck、布局和 PPTX smoke。
Worker 不能借用仓库 `node_modules` 或 Host 的动态模块解析。插件清单和 Agent 身份校验留在
Backend 入口，由 Host 提供 `plugins/manifest` 与 `conversation/selected-agent`。Worker 从
`@app/schemas` 只内联 `chart-number-format` 的数字格式校验和格式化函数。

构建链的运行时值导入和转导出使用 `@plugin/slides/shared/*` 语义子入口，类型仍可从根桶导入。
ESLint 检查构建入口、compose 和物化代码。[制品门禁](../../../../scripts/verify-backend-bundle.mjs)
按 Worker 输出单独检查 metafile，禁止根桶、身份模块、插件清单、semver 和源码定位使用的 Acorn
进入 Worker，也禁止把依赖留给 Host 在运行时解析。

元素 box 的宽高允许零，不允许负数或非有限值。Yoga 拥挤布局产生的零尺寸仍进入同一 RenderModel/Inspect 链，由已有 `zero_sized_renderable`、`layout_constraint_compressed` 反馈节点、源码与父级约束；传输 admission 不裁掉节点、不补尺寸，也不把这种布局事实升级为内部合同故障。

协议版本、request id、source/payload byte limit、严格 JSON 值与全部结果字段都经过 codec 校验。Flex 编译结果只有在 Worker 内通过 compiled compose 语义复验后才能返回成功；非法自定义几何等源码问题返回 `compose_contract` 及具体字段路径，不能伪装成 Worker 或协议故障。App Server 仍会在消费端复验同一结果，形成跨进程边界的双向合同。PPTX 输入额外限制 slide、element、SVG 数量以及 JSON/二进制总字节，拒绝任何未物化的文件路径；公式 element 与 inline formula run 必须通过 `shared/mathFormula` 的 canonical admission，不能在 Worker codec 另建一套公式定义。结果必须是 64 MiB 内的 ZIP，并以 transferable `ArrayBuffer` 返回。领域对象里的 `undefined` 可选字段在 Worker 边界统一投影为真实 JSON，诊断条数和文本长度也在出口截断，避免极端输入把大结果解析成本重新带回 UI 共享进程。

正式 compose 是整稿原子合同：底层 Flex compiler 为诊断保留的 `rejectedSlides` 只要非空，
就必须返回 `compose_contract`，保留原 1-based 页码、0-based 源数组索引及作者字段原因，不能
返回缩水的 `ok:true` 再让上层仅报页数不符。Flex 字段 admission 使用具名
`FlexComposeContractError`；未知 Yoga/runtime 异常不回显内部 message，也不伪装成可改稿问题，
而是要求恢复运行环境后重试同一源码。修改稿成功后必须仍保留所有请求页。

未知 layout 异常通过 feature-local `PresentationComposeDiagnosticsPort` 保留原 error、执行阶段
与请求页数。生产 Worker entry 在自己的内部 stderr 追加 requestId；显式 in-process adapter
也绑定诊断接收方。该端口是进程内观测，不进入 Worker response、draft、CLI 或工具 observation，
也不让纯编译函数加载 Host logger。安全失败结果不能替代内部根因记录。

PPTX 物化中不影响导出的降级事实（例如文字透明度因颜色继承而未写入）经 `materializePresentationPptx` 的可选 `logger.warn` 报告，与上面同一原则：Worker entry 写内部 stderr（事件名 `slides.pptx.<code>`，带 requestId），进程内 adapter 走 `Logger`，不进入 Worker response。

Host 发送前发现的 materialization DTO admission 失败属于确定性的 `contract` 错误，并投影为 `slides.materialization.contract_invalid`。它表示内部 DeckSpec 与 Worker 合同失配，Agent 不应重试或改稿。Worker 内的 `MathFormulaError` 通过独立 `formula` failure 保留稳定 code：作者可修正的 LaTeX、宽度和行高问题只失败当前请求且继续使用健康 Worker；公式投影或 PPTX patch 缺陷则交由 build-failure 策略阻止随机改稿。只有 Worker 启动、协议响应、超时、未知执行异常或 crash 才属于 `build_executor_unavailable`。这三类语义会直接影响 Agent 的恢复动作，禁止重新合并。

发布制品固定为 `dist/backend/presentation-build-worker.cjs`。backend build 会用真实 Worker 验证合法/非法 TypeScript、从发布目录加载 Yoga 完成一次 Flex 编译，先确认不支持的 LaTeX 返回稳定公式 code，再实际生成、解压一份包含 block/inline 原生公式的 PPTX，确认同一 Worker 可继续工作、OMML 存在且 placeholder 已清零。

Worker、App Server 入口和完整 backend 的体积上限以制品门禁为准。App Server 入口不得引用 PptxGenJS、Pptx Automizer、DeckAssembler、Structured/FreeformCompiler、PatchCompiler 或 materialize 函数。生产缺少 Worker、Yoga helper、PptxGenJS/JSZip 或 runtime 制品时 fail closed，不回退到 App Server 内执行。

backend 的四个 CJS entry 统一启用 esbuild syntax minification，只约简等价表达式；identifier 和 whitespace minification 保持关闭，继续保留运行时标识符与行结构。不能为追求体积打开 identifier minification，除非先证明错误分类、日志和第三方运行时不依赖名称语义。
Node 加载的 CJS 使用 UTF-8 编码，中文清单、帮助和设计说明以原文字节打包。

Zod 4 使用直接 namespace import（`import * as z from 'zod'`）。esbuild 无法裁剪经重导出的
`{ z }` namespace，会把未使用的语言包与 API 一起内联；直接 import 保留所需验证能力和默认英文诊断。
升级后的入口约 2.04 MiB、build Worker 约 1.52 MiB，继续遵守原有体积上限。
背景见 [Zod 国际化说明](https://zod.dev/error-customization#internationalization)。

Yoga 运行时从 `yoga-layout/load` 出发递归收集相对 ESM import，只发布实际加载的 JS/WASM-base64 模块、最小 package export 与 runtime manifest。构建门禁会重新计算闭包并要求制品文件集合完全相等；C++/TypeScript 源码、声明文件和 sourcemap 不进入生产 artifact。升级 Yoga 时由模块引用关系自动调整复制集合，不能恢复整包目录复制。

TypeScript compiler 继续以插件自包含的精确版本发布，并与 `lib.es2020` 的真实声明引用闭包放在同一 runtime。构建只压缩 compiler 的空白和等价语法，明确关闭 identifier minification；transform 合同写入 manifest，门禁限制 compiler 为 6.5 MiB 并用真实 `createProgram` 同时验证合法源码、非法标准库调用和实际加载的声明闭包。这样减少安装与首次解析字节，同时保留诊断和 compiler API 的标识符语义。

`PatchCompiler` 仍是独立 engine 能力，供显式 harness 与 patch 回归测试使用；当前生产 coordinator 没有 patch 调用者，因此不实例化它，也不在 `SlidesEngineExecutionAdapter` 暴露无调用者的 `compilePatch`。如果恢复产品级 PPTX patch，必须先为它定义可序列化输入和 Worker 执行合同，不能把 Pptx Automizer 接回 App Server 入口。

开发态 `pnpm run dev:electron` 同样先执行 Slides 正式 backend build，并在启动 Electron 前等待该 Worker 制品存在。不能只构建 inline App Server backend：inline bundle 负责插件源码入口，不会替代插件自有的 Worker 与运行时资源。

Flex 的同步文本估算复用 `@linnya/text-measurement-core`。该 portable package 与宿主共享同一 deterministic heuristic，Worker 不反向加载 Plugin SDK、Electron 或 Main 的文本测量装配。

无横向约束的绝对定位 Text 不参与 Flex 流。Worker 返回其临时估算盒后，codegen 在 Host 已装配的系统字体 runtime 中通过 `engine/text/materializeIntrinsicTextBoxes` 完成最终尺寸物化，再落库和请求 PPTX 构建；Worker 不因此获得字体文件访问能力。

## 形状文字缩字结果

物化 protocol v6 必须携带按页、深度优先绘制顺序排列的 `shapeTextAutofit`。Host 在准备自包含 DTO 时复用预览 mapper 与 text finalizer，输出每个非空 freeform 形状文字的 fontScale / lineSpacingReduction；codec 校验页数、形状数量、有限值与范围。缺失或非法结果直接拒绝，不允许 Worker 用 heuristic 重算。Worker 使用 `PreparedDeckAssembler` 与 `FreeformPptxCompiler`，只把标量写入 normAutofit；Host / 测试的显式 in-process 入口继续由 DeckAssembler / FreeformCompiler 统一准备。实际包及禁止重测的回归见 `backend/__tests__/shape-text-autofit-pptx.test.ts`；backend artifact smoke 另验证真实 Worker 写出 55000 / 9000。

物化 protocol v6 起，图片字节走请求里的 `images` 图片表：Host 打包时把每个 `{ kind: 'data_uri' }` 图片来源（图片元素的 `src`、页面背景的 `image`）换成 `{ kind: 'materialized_image', index }`，同一张图只放一次；Worker 解码时换回 data URI，下游编译器不感知图片表。JSON 上限按打包后的传输形态计。切条、裁细节等手法会让同一张照片被引用很多次，逐元素内嵌曾让 10 页稿超过 64 MiB 并被误报成 `contract_invalid`。实现与说明见 `functions/materializationImageTable.ts`。

不同图片的解码字节另有 40 MiB 预算（`PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES`）。`preparePresentationMaterialization` 在图片解析完成后检查，超出时报 `slides.asset.image_budget_exceeded`，告诉作者缩小照片或少用几张不同的图。这是作者能改的素材问题，不能落到 Host admission 的 `contract` 错误里。预算留出余量，保证打包后的 JSON 和 64 MiB 结果 ZIP 都放得下。

含背景磨砂的页面在 Host 侧按实际绘制顺序取得下层 RenderModel。Chromium 与编辑器共享卡片采样、半径与圆角算法，返回仅覆盖卡片的透明 PNG；导出副本将其插入原形状下方，并与其他素材一并核对字节预算。普通页面无需唤醒栅格 Worker。

可信二次排版使用独立的 measurements 请求字段。宿主仅从首轮校验后的内容准备段落、字体度量及已授权图片比例，按布局身份交给 Worker，遵守物化 JSON 字节上限。不执行第二次源码，不从作者参数读取该字段。
