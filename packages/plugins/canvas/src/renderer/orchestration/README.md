# Canvas 表面装配

这里连接正式 feature、kernel 和 Host 端口，不持有第二份文档或交互状态。文档、草稿、连线、布局及选择仍由各 feature 的公开能力拥有；样式和业务计算继续由相应 functions 完成。

`createCanvasSurface` 是唯一组合根。先创建 session、异步 kernel、正文采样、草稿、选择/打开与视口能力，再完成意图分发，随后安装只读、DOM/显示/Host 订阅和键盘命令，最后打开文档。只读订阅使用 `immediate`，会同步清除 kernel 预览并回发意图，因此不得在分发能力装配前启动。不能把后续 DOM 安装提前到 kernel 创建的等待之前，也不能给装配步骤增加异步等待。装配中途抛错时，已完成阶段的 owner 按显式关闭序列的同一顺序回滚（kernel 之后的各阶段依次扩大范围），否则 kernel 持有的 WebGL 上下文随抛错泄漏。

- `createCanvasSurfaceSession` 只创建文档 session、各 feature 能力和局部表面状态。
- `createCanvasSurfaceRendering` 连接同一 kernel 的 raster、可见内容刷新和正文导航。
- `createCanvasSurfaceDraftEditing` 统一文字草稿、正文编辑与拖动的保存边界；`createCanvasSurfaceSelection` 处理切换/打开与连线协作，`createCanvasSurfaceCreation` 组织新卡和树节点创建。
- `installCanvasSurfaceBindings` 显式启动选择能力的只读订阅，再安装 DOM/显示投影、剪贴板、保存及历史恢复入口，返回各自的清理句柄。
- `createCanvasSurfaceIntentHandler` 将 kernel 手势意图送到正式文档能力。内核装配完成时发出的 `render-status` 由组合根立即消费，此时后续编辑能力尚未安装。
- `createCanvasSurfacePresentation` 只产生惰性的 Vue 只读投影；`createCanvasSurfaceCommands` 和 `createCanvasSurfaceOperations` 组织键盘/工具栏触发的跨能力流程。
- `createCanvasSurfaceFacade` 只暴露页面合同；`createCanvasSurfaceDisposal` 显式保持关闭顺序，先停交互与订阅，再结束编辑，最后释放 raster/kernel。

草稿保存后的 reveal 和树创建使用延迟读取的 viewport 引用；创建能力时不会提前读取尚未装配的 viewport。依赖类型放在本层 `definitions`，通过明确返回值连接，不能用未初始化字段、断言或空对象 fallback 绕过初始化约束。各阶段的引用只用于装配，不作为新的 store。

页面装配在 `openCanvasPage`：`CanvasView.vue` 只交出三个宿主元素和写回界面状态的回调（统一动作入口、报错、看大图、锁定文字阅读、拖入提示），拿回就绪后的各能力。它先打开内容 owner 与卡面记忆，再调用组合根，表面就绪后按审阅、文档详情、滚轮提示、新建、改图、搜索、媒体输入的顺序挂上页面能力（各能力订阅 session 的先后与此相关）。`dispose` 任何时刻都可调用：表面还没就绪时，就绪后立即关掉、不交给页面；之后的能力装配中途抛错，表面仍会在页面关闭时释放。

卡面记忆在页面里先于组合根打开：`openCanvasRasterMemory` 读记录并预先解码，页面等它的 `ready`（最多 40ms）之后才调用 `createCanvasSurface`。这个等待在组合根之外，组合根内部仍不允许异步等待。`canvasCardContentPorts` 把内容 owner 的身份、读取中、可见性和引用四个读取口映射成表面端口，`createCanvasRasterPresentation` 用它们决定哪张卡现在出图，`createCanvasRememberedFaces` 用它们决定能否先画上次的画面、换成正式图时要不要淡入。

验证使用 Canvas 的 typecheck、lint、test、帧闭包门禁以及 renderer/render-worker 构建。表面流程测试以正式组合根验证空画布打开、初始意图回发、关闭与重开；正文保存、历史恢复、选择/打开、视口和主题投影由对应模块流程测试覆盖。真实图形像素和输入仍使用 kernel owner 文档中的 Electron probe。
