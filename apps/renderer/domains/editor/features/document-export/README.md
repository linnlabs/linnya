# Markdown 文档导出

本 feature 拥有平台 Markdown 的打印内容投影；Workspace 的 import-export 只负责纸张、边距、保存框与交付，不能解释图表规格或依赖图表内部运行时。

领域公开入口 `domains/editor/document-export.ts` 中的 `prepareMarkdownHtmlForPdf` 接收同步固定的 Tiptap HTML 快照，在独立文档中把所有图表 figure 转成自包含 SVG 图片，再返回 HTML。它通过 ChartBlock 的正式 HTML 准入读取规格，通过 chart-reading 的 `renderChartPrintImage` 绘制，不读取或修改当前 NodeView、文档或阅读会话。未挂载和虚拟化离屏的图表也完整参与导出。调用方不能改用 Editor 总入口，以免带入完整 UI 和会话运行时的初始化副作用。

图片包含标题、说明、默认完整数据、图例与量尺脚注，不复制工具栏、tooltip 或阅读筛选。打印采用浅色主题，保留规格选择的色系与显式颜色；SVG 图片在 Chromium PDF 中保持矢量清晰度，不需要在禁止 JavaScript 的打印窗口重新运行 ECharts。图表按序逐张绘制并释放实例，生成失败或规格不合法时中止整次导出并由 Workspace 报错，禁止静默丢图。

分页与纸张宽度仍由 Workspace 的打印 CSS 拥有：图片保持宽高比缩放，图表 figure 避免内部断页。超出单页高度的任意长内容不在此处裁剪或丢弃。

验证入口：`orchestration/prepareMarkdownHtmlForPdf.test.ts`，使用正式 ChartBlock HTML 序列化与真实 ECharts SSR，覆盖八类图表、文本与图例完整性、非法规格和渲染失败。最终 PDF 的清晰度与分页需要真实 Electron 导出后逐页视觉检查。

图表图片中的题注和说明排在绘图区、图例及量尺脚注之后；替换 figure 时去掉原 DOM 题注，避免 PDF 重复。普通图片的 HTML 序列化保留独立 figcaption，空题注不输出占位。

`parseMarkdownDocumentForExport` 供 Workspace 批量导出使用：用与编辑器相同的 extension registry 构建生产 schema（首次导出时才加载并缓存），再走打开文档时的同一严格解析。它不依赖活动编辑器，没有打开任何文档时也能导出；未知属性或结构不合法时抛出，由调用方把这一篇记为失败。

`renderMarkdownClipboardHtml` 供“按内容复制”使用：把一段 Markdown 源码按同一份生产 schema 解析，再走编辑器块复制的 HTML 渲染，得到可贴进外部应用的语义 HTML。引用节点带完整来源快照；公式不经 Markdown 二次渲染（反斜杠和下划线会被吃掉），按源码输出并标上节点类型，粘回编辑器时仍是公式节点。图片换成文字：网络图片是链接，其他来源是说明文字；写错的图表等不合格的块按原文成为代码块。规则与回答另存共用 [Markdown document core](../../../../../../packages/markdown-document-core/README.md#用户触发的正文降级)。调用方经 `shared/ports/markdownClipboardHtmlPort` 取用，不直接依赖编辑器内部。

HTML 原文块的标准 Markdown 与批量导出直接写 `source`，纯文本的字面换行模式按既有设置将换行编码为 `\n`。Tiptap `getHTML()` 与外部 HTML 剪贴板只提供净化后的显示内容。PDF 使用该静态快照，图片以替代文字展示，折叠状态取自源码。Workspace 当前没有独立的 HTML 文件导出，Word 导出仍是禁用的占位入口。
