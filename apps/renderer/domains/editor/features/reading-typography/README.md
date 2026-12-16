# 阅读排版

用户按自己的眼睛调 Markdown 文档的显示字号和正文字体。这是本机的查看偏好，所有 Markdown 文档一起生效，不改文档内容，不进工作区、不跨设备同步。

## 入口与操作

- 文档标题栏“⋯”菜单里的“阅读排版”，在同一个按钮下展开浮层；改动即时生效，点外面或 Esc 关闭。只有当前是 Markdown 文档时菜单里才有这一项。
- 字号五档：小 14、标准 16、中 17、大 18、特大 20（px，正文字号）。
- 字体两种：无衬线（苹方 / 微软雅黑，即界面字体）和宋体（宋体-简 / 宋体）。只用 macOS 与 Windows 都自带的字体，不打包字体文件（用户 2026-12-06 定）；楷体在新 Mac 上要从字体册另外下载，所以不提供。宋体栈先列 Charter / Georgia，让西文和数字用同风格的衬线体。
- 快捷键只在文档视图里生效：⌘= 调大、⌘− 调小（到两端停住）、⌘0 把字号恢复到标准，字体不动；浮层里的“恢复默认”两项一起恢复。Windows 用 Ctrl。Desktop 没有应用菜单，这几个组合键不会和窗口缩放冲突。

## 怎么生效

文档视图根节点（`EditorContent.vue` 的 `.editor-main-content`）同时带 `.editor-reading-scope`，并在行内设置 `--editor-reading-scale`（字号 ÷ 16）和选宋体时的 `--editor-reading-font-family`。

`styles/tokens/typography.css` 在 `:root` 和 `.editor-reading-scope` 上各声明一遍按缩放计算的正文、各级标题、段距和正文栏宽。自定义属性在声明它的元素上求值，子孙拿到的是算好的值，所以只改根节点上的缩放不够，必须在这个节点上重新声明，改这组 token 时两处保持同一份。表格（0.875em）、代码、公式按 em 跟随；正文栏宽同比放宽，每行字数大致不变，但受窗格宽度限制。字体只作用于正文，代码块和行内代码各自用等宽字体，公式由 KaTeX 决定。

同一份 token 还被画布卡片位图、PDF 导出等不在这个节点下的地方读取，它们拿到的是 `:root` 上的标准值，不跟着变。

## 换字号时不跳

切换前记下视口中间那一块和它的位置，排版变量写进 DOM 后重测已渲染窗口的块高，再把那一块放回原位；停在文首时保持文首。这部分由 RenderVirtualization 公开的 `preserveViewportDuringRelayout` 完成，本 feature 只决定何时调用（`orchestration/useReadingTypographyView.ts`，watch 用 `flush: 'pre'`，要在 Vue 写 DOM 之前取锚点）。离屏块仍是旧排版下量的高度，滚到附近重新渲染时由虚拟化的提交流程补偿；批注面板等跟着块位置走的东西通过 `onRelayout` 重排。

## 谁跟随、谁不跟随

- 跟随：Markdown 文档视图；画布单张文档卡的近景详情（`ReadonlyDocumentPreview` 的 detail 模式，正文按“容器宽 ÷ 缩放”排版再整体放大，标题行保持原尺寸）。
- 不跟随：悬停引用和 Composer 引用的首屏预览（露出后尺寸不变的合同）、画布卡片位图、PDF / HTML 导出。所以在非标准字号下，选中画布文档卡从位图换到近景详情时正文会变大一档，这是预期行为。

## 分层

- `definitions/`：档位、字体、默认值、快捷键类型。
- `functions/`：缩放、字体栈、步进、快捷键识别与显示文字，都是纯函数；操作系统平台判断复用 `@/shared/utils/platform`（`isMacPlatform`）。
- `store/`：Pinia store，只存 `fontSize` 与 `font`，用 Renderer 的持久化存储（键 `editor-reading-typography`）。
- `orchestration/useReadingTypographyView.ts`：文档视图接入（样式、保持位置、快捷键）。
- `ui/ReadingTypographyPanel.vue`：浮层，挂在 `HeaderRightSection.vue` 的文档菜单按钮下。

业务测试在 `__tests__/readingTypographyView.test.ts`：快捷键步进与两端停住、⌘0 只恢复字号、不拦截其他组合键、恢复默认。真实排版与滚动位置用 Desktop 探针在真机验证。
