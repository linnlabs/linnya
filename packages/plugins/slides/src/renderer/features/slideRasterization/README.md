# Slide Rasterization

本 feature 是 Slides Renderer 的单一离屏栅格入口。它消费 shared `SlideRasterRequest`，复用 `konvaPreview`
builders 与 `renderVisualResources` 已解码的图片/图表，输出 canvas、ImageBitmap 或 PNG bytes。

`functions/createKonvaRasterCanvas.ts` 只组装 Konva 实例，所有视觉字段仍由 `konvaPreview` builders 翻译。`orchestration/renderSlideRaster.ts` 只编排资源预载、canvas 构建和格式导出。deckNavigator 缩略图流程、hidden worker 与后续 CLI adapter 都必须从本 feature 进入，禁止复制节点 switch 或尺寸计算。

renderer 内 thumbnail raster 与主舞台共用图片、图表注册表，避免重复 decode / ECharts 栅格化；hidden worker
运行在隔离上下文，使用同一 feature 代码但持有自己的注册表实例。raster 使用严格失败模式，图片或图表任一
资源失败都不能静默输出残缺 PNG。

离屏 Konva 只能从 `functions/konvaRasterPrimitives.ts` 装配 Stage、Layer、Group 和实际使用的 shapes；禁止恢复
`import Konva from 'konva'` 根入口，否则会把未使用的 shapes、filters 与 Transformer 带入 worker。

`worker/workerEntry.ts` 是同一 raster core 的隔离宿主入口。它先用当前 Paint 真实完成 linear gradient slide 的 Konva 渲染和 PNG 编码，再发送 ready；每次请求先由 `assertSelfContainedRasterRequest()` 拒绝未物化图片，再调用 `renderSlideRasterResult()`：PNG 请求编码成文件，`rgba` 请求直接交出 canvas 的非预乘像素，供 backend inspect 读取字下底色。worker HTML 使用 `default-src 'none'` CSP，preload 只暴露协议 bridge，不暴露 Node 或文件系统能力。

PNG 编码用同步的 `canvas.toDataURL`。Chromium 的 `toBlob` / `convertToBlob` 在窗口主线程上要等页面空闲才开始编码，最多等 1 秒，开始后最多再等 5.7 秒，hidden worker 窗口多数时候等不到空闲，所以不能改回异步写法。专用 Web Worker 线程里的 `convertToBlob` 直接编码，没有这个等待。

取消由 renderer 按 requestId 持有 `AbortController`，preload 只转发稳定字符串并抑制已取消请求的结果。禁止把 `AbortSignal`、DOM 对象或其他原生实例穿过 `contextBridge`；它们不属于 shared wire contract。

presentation 查询、页选择、资源授权与物化、输出路径、manifest、asset 登记和 provider 转换不属于本 feature。request/response/ready codec 位于 shared raster 合同，backend definition 和 worker preload 必须共同使用它，不能各自解释消息结构。

`orchestration/renderSlideRaster.test.ts` 的窄轴标题回归覆盖六字输出、完整文本框裁剪与字形位置。节点按结构定位，坐标断言遵守 shared render-geometry 的中心坐标与局部 offset 合同；`group.x/y` 不能当作文本框左上角。真实字体、中心旋转和 PNG 像素由 `pnpm --dir packages/plugins/slides run smoke:raster-worker` 补充验证。
