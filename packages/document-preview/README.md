# 用户文档预览

本包是行内引用（`@`）、对话文档引用和画布共用的用户预览呈现。内容来自正式
`DocumentPreviewResult`，标题、状态、类型图标、紧凑排版与首屏范围只定义一次。Canvas 消费本包，不维护自己的 Markdown 解析、字号、图片删减或摘要图。Workspace
Markdown 的块呈现归
`markdown-document-core/workspace-preview`；其他类型继续消费其正式封面及 Host 类型贡献的交互详情。

调用方显式提供 Document、逻辑容器宽度、主题、AbortSignal 与可选首屏高度；可选 `locale`（如 `zh-CN`、`en-US`，缺省 `zh-CN`）决定外壳文字（状态说明、无标题时的标题行、打开按钮的无障碍名称）和正文里行内引用、参考文献、图表标注等的语言。Host 的只读预览传入当前界面语言；隐藏 worker 等不知道界面语言的消费方省略它，卡片位图里的兜底字保持中文。宽度不包含相机缩放或 DPR；正文默认 14px、按可用宽度换行。主窗口与隐藏 worker 显式导入同一个
`style.css`，不注入另一份样式。`style.css` 不带设计变量：主窗口由 Host 提供 `@linnya/renderer-ui/tokens.css`，隐藏 worker 等独立页面在导入本样式前显式导入它，插件制品不重复打包 Renderer UI 样式。调用方负责身份和项目范围、数据读取、订阅与打开文档的授权；本包不接触 Host、数据库或可写编辑会话。

正文里的行内引用沿用 `markdown-document-core` 的同一外观。调用方可传 `referenceTypeIcon(nodeType)`，引用显示与文件树同一的类型图标；隐藏 worker 等拿不到类型图标的消费方省略它，引用用通用文件图标，与标题图标的降级一致。

`createDocumentPreviewSurface`
返回 DOM 和独立 disposer；字体/图片的最终绘制屏障由实际绘制宿主完成。live 消费者换目标或卸载时释放；光栅消费者在 paint 结束或失败时调用
`disposeDocumentPreviewSurface`。自定义交互详情通过 `externalBody`
共用标题与正文槽，不能再在消费方复制标题/正文外观。

Workspace Markdown 正文里的图片由调用方经 `images` 提供：`acquire({ source, maxEdgePx, signal })` 返回可用的地址和 release，`scale` 是显示倍率（主窗口传屏幕倍率，位图传出图倍率）。本包按“图片显示宽高 × scale”取不小于它的最小一档（`selectDocumentPreviewImageTier`，512/1024/2048），所以不糊也不多取。正文有图而没传 `images` 时明确失败。调用方负责缓存与复用，本包只在表面释放时逐个 release。

全文（不传首屏高度）默认整篇排完、图片全部取到才交付，供位图和导出一次画全。自己会滚动的 live 预览传 `deliverAtPx`（一般取“当前滚动位置 + 两屏”）：表面排到这个高度就交付，其余正文在交付后分批接着往下排，这个高度以下的图片滚到附近才取；`completed` 在全部排完时兑现，续排失败时拒绝，消费方必须撤下这份预览。拿到表面后要在同一个任务里接入文档，续排靠真实排版给每批计时。

传了首屏高度时表面固定为该高度（Canvas 卡面按卡高铺满）；再传 `fitContentHeight` 则只限最大高度，内容不足时按内容收短（悬停浮层的短文不留空白）。封面图带像素尺寸，解码前就按真实比例占位。首屏正文排到表面底边，确实还有下文时在底部淡出；详情滚动区还有下文时使用同一规则（`document-preview-more-below`）。消费方用 `--document-preview-fade-color` 与 `--document-preview-fade-radius` 提供所在面板的底色和底角圆角；容器比可见范围大时（Canvas 纸面内缩），位图传 `visibleInsetPx`，live 详情设置 `--document-preview-fade-inset`，让正文和淡出在可见边缘结束。淡出是渐变覆盖层，不用 `mask-image`：离屏位图绘制时遮罩会让整块正文消失。

表面显式持有明暗主题，加载 Renderer
UI 正式语义 token。Canvas 不对文档表面额外着墨或覆盖标题颜色；纸张材质属于外层。真实 Workspace 根节点的布局隔离由内容 owner 负责，Host 编辑器的全局留白、图注和字号不得污染预览。

业务回归在 Host
workflow 的首屏/全文/恢复/范围生命周期、Canvas 文档表面的前后台一致性，以及
`dev/probes/run-preview-parity-probe.mjs`
的真实 Electron 图像对照中完成；本包不复制一套只断言 DOM 字段的测试。
