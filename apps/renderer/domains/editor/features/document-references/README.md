# 行内文档引用交互

公开 `createDocumentReferenceExtension` 继承 portable core 的同名 inline
atom，仅装配 Host
NodeView 与 @ 候选。持久属性仍只有 documentId/referenceId，复制的出现位置分配新 referenceId；标题、路径与项目可用状态通过通用
`@plugin/renderer/documentReferences` 查询，不复制到正文属性。

@ 候选限定当前项目，代码/公式与输入法组合不触发提交；键盘上下选择、Enter 插入、Escape 关闭。引用支持 Tab/Enter 按稳定ID打开，目标删除/越界分别显示状态；插件不可用保留身份，点击时显示用户可主动触发的“启用插件”或“前往插件商店”动作。App 通过
`DocumentTypePresentationPort`
注入现有插件生命周期与导航，Editor 不读取插件 store。候选图标取 document type
contribution，排序复用 Workspace 的 last_opened_at/updated_at 正式事实。Workspace
rename/move/delete/transfer 与插件启停事件刷新当前标题和可用状态，旧异步响应不能覆盖新的读取。

引用标签上的文字（还没查到目标时的“文档”、目标已删除时的“文档已删除”、在其他项目时的“其他项目的文档”，以及对应英文）取自 `@linnya/markdown-document-core/references` 的 `documentReferenceLabel` / `documentReferenceGenericLabel`，与只读预览、画布卡片同一份，不在 Editor 文案目录另写；预览浮层名称和无法打开时的提示取自 Editor 文案目录的 `editor.documentReference.*`。两类文字中英文都有，切换界面语言时已显示的标签随之重画；预览挂载失败时浮层里只显示一句可读提示，内部原因交给 `report` 记日志，不展示原始报错。写进文档文本、剪贴板和给 Agent 读取的 Markdown 投影（如 `[文档当前不可访问]`）与纯文本占位保持固定中文，不随界面语言变：它们是持久化或交接给 Agent 的内容，需要在任何界面语言下稳定一致，不是界面文案。文件夹的改名、移动、删除只让它所在项目的引用缓存失效并重读，别的项目的文件夹事件不触发（事件没带项目时按相关处理）。

悬停时序用 `shared/hover-preview`（与对话输入框的引用标签同一套）：停留 150ms 开始读目标并在还不可见的浮层里排首屏，停留 400ms 且内容排好、位置算好才露出；内容没排好最多再等 150ms，然后露出共用预览的占位。露出前移走立即取消，露出后移走 200ms 关闭，回到标签或进入浮层则保留、不重建。目标被修改、改名、删除或类型插件启停时只刷新标签，不关闭正在看的浮层：共用预览自己订阅同一批变更，读到新内容后原地替换，已删除等状态也在原处显示。浮层只限定最大高度并裁切，滚动在共用预览内部，浮层宽度不随滚动条变化。

浮层露出后尺寸不再变：按内容高度显示，最高 380；首屏装不下时，指针或键盘焦点进入浮层后在原地换成全文（或 provider 的只读详情），下文在浮层内滚动，没有展开按钮；首屏已是全文且类型没有自己的详情时移入不重排。Markdown 全文只生成 portable
DOM，不装 NodeView、不递归请求引用文档；有 readonlyPreviewComponent 的类型改为懒挂载它自己的只读详情，离开后立即卸载。离开或销毁后不会打开晚到的预览，详情异步返回后也会释放。窗口内的候选和预览采用 Renderer
UI token。

引用外观（“淡墨”：只取 currentColor 的淡底、4px 圆角、无边，不撑高正文行）只在 `markdown-document-core` 的 `style.css` 定义一次，编辑器、悬停预览、画布卡和渲染 worker 共用；本 feature 只补悬停加深与键盘焦点环。引用解析出类型后改用与文件树同一的类型图标（`renderIcon`），目标删除或越界时回到通用 DocumentIcon。

独立正文消费者通过 Host 工厂的同名 extension
override 装配。Workspace 的正式注册点是
`core/extensionRegistry.ts`，后端 schema、同事务保存索引、可信 Markdown 读取与 Pending 接受/拒绝/部分决策已同步接入。共享 Markdown
serializer 调用 NodeSpec 的严格身份投影，缺少当前 presentation 时明确失败，不把通用占位字当成 Markdown 链接。生产 schema
conformance 与真实 parser→Revision→节点物化共同验收。

预览浮层挂载后由已有Floating
UI的fixed定位、flip/shift与size约束管理，autoUpdate跟随占位换成正文时的高度变化、滚动、视口改变与宿主transform移动。可用宽高与既有尺寸上限共同约束面板，内容在面板内滚动，不能让恢复或只读翻页操作落到屏幕外。关闭先释放观察/RAF与在途定位，再交还焦点边界和详情，晚到结果不能修改旧浮层。定位能力只属于此NodeView，无产品类型特判或全局注册。参考官方[尺寸约束](https://floating-ui.com/docs/size)和[自动更新生命周期](https://floating-ui.com/docs/autoupdate)。

读取较慢时占位与随后到来的正文高度可能不同，重定位沿用上一次成功placement作为偏好；同侧仍放得下时不能因内容缩短而跨锚点跳位，把鼠标下的操作移走。窗口空间变化使该侧无法容纳时仍由flip/size重新选择并约束位置。
