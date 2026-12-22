# Text Measurement

完整 Linnya Backend 通过 platform runtime effect 装配 Browser Pretext client/cache 与 HarfBuzz；Desktop Host 通过窄端口提供隐藏浏览器 worker，Backend 不创建或读取 `BrowserWindow`。独立 backend 进程不能直接沿用模块默认的 heuristic：需要通过 plugin SDK 持有 `SystemTextMeasurementRuntime`，让系统字体目录就绪后再初始化 HarfBuzz cluster advance，并在进程结束时 dispose。standalone runtime 不启动另一套隐藏 Pretext 窗口；HarfBuzz 不可用时会保留 `heuristic` provenance，不能伪装成确定性测量。

文本测量是平台排版能力：给定文本、字体、字号和盒宽，返回行数、高度、最大行宽等结果。它不是 Slides 专属能力，因为 conversation 估高、Slides renderer 和主进程测量 worker 都会消费同一套规则。

无 Electron、无 DOM 的 DTO、单位换算、同步 service 与 deterministic heuristic 已归入 `packages/text-measurement-core`。本 feature 负责宿主环境装配与兼容入口；`infrastructure/system` 持有 headless Node/standalone CLI 可复用的 HarfBuzz runtime 和 CJS/ESM loader，不能放回 `electron-main`。可信 compute Worker 直接打包 portable core，不能反向加载 Plugin SDK 或复制一套字符宽度规则。

## 边界

- `definitions/`：平台通用测量 DTO，不依赖 PPT、conversation、Vue、Electron 窗口对象。
- `functions/`：单位换算、字体字符串构造等纯函数。
- `adapters/`：真实浏览器 Pretext adapter 与 heuristic fallback adapter。
- `infrastructure/browser-pretext/`：data-only 协议、Backend 测量 client/cache；不能 import Electron。
- `system.ts`：后端插件 SDK 通过此入口取得系统测量与 portable core 单例，避免独立进程加载浏览器 Pretext 装配。
- `infrastructure/system/`：headless Node 可复用的系统字体与 HarfBuzz runtime。
- `orchestration/`：`TextMeasureService` 与默认 Backend runtime 装配。

Browser Pretext 的 IPC DTO 由 `infrastructure/browser-pretext/protocol.ts` 中的 Zod schema 定义。
该投影保留协议版本、字段校验和可选字段省略规则。测量对象内部未声明字段忽略，已有的错误结果仍区分文本与字簇。

## 归属纪律

- 这里不能 import `src/features/ai-ppt`、`@app/schemas/ai-ppt` 或 renderer domain。
- 依赖 Slides/PPT 类型的输入收集逻辑仍属于 Slides：generated DeckSpec、RenderModel 与 LintInfo 的 measurement input / prewarm 已迁到 `packages/plugins/slides/src/backend/engine/text/`。
- BrowserWindow worker 托管仍归 `src/electron-main/measurement` 和 `HiddenWorkerHost`，其 Electron adapter 位于 `src/electron-main/desktop-capabilities/text-measurement-worker`；Backend 只能接收批量测量端口。
- cache、prewarm、同步读取和 fallback 属于本 feature，不能迁入 Desktop adapter，否则 App Server cutover 会改变热路径与排版语义。
- 系统字体文件、HarfBuzz shaping 与格式桥属于本 feature 的 headless 基础设施；系统字体定位规则由 `infrastructure/system/` 唯一持有，默认 Backend runtime 与 standalone system runtime 共用；两者的生命周期各自独立，standalone 入口不加载 `browser-pretext`。

Slides 自动宽度 materialization 在 Backend 完成：预热与最终排版使用相同 cluster provider，Worker 的同步启发式只提供临时布局值。最终编译证据记录实际 advance source；不可用系统测量时保留 heuristic 标记。

HarfBuzz 的有界 LRU 缓存保存字体单位下的 shaping 结果，按解析后的字体 face、完整 cluster 序列和 shaping 输入区分，不按字号和字距重复缓存。字号/字距通过 portable core 的 `projectFontUnitAdvances` 同源投影；字体路径只留在宿主缓存，公开结果只携带数值事实。当前字体实例未启用随字号变化的 optical sizing/variation；将来引入这类 shaping 输入时必须加入缓存身份，不能继续当作普通字号缩放。

### 横向字宽的字体输入

系统测量只读取 HarfBuzz 的簇位置和横向前进量。对于使用静态水平字宽、没有轮廓定位依赖的 TTC 集合，按表读取并在内存中组装仅供本测量器使用的数据。保留字面顺序、字符映射、字形编号、水平度量和替换规则，同一表只读一次。集合中任一字面需要变化轴、定位或其他布局引擎时仍使用原始文件。字体扫描、绘制、导出、嵌入与轮廓查询始终使用原字体。测量数据没有可绘制轮廓，不写磁盘，不对外提供，不用于计算字形边界或垂直排版。
