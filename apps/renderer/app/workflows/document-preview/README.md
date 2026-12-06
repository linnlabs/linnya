# 通用文档只读预览装配

本 workflow 拥有用户预览的读取、范围订阅、首屏与全文的切换、恢复和打开动作。行内引用浮层、Composer 引用和 Canvas 近景都挂载这里；消费者只负责定位与生命周期，不再自己生成摘要、正文或切换全文的控件。

`@linnya/document-preview` 拥有唯一的标题、类型图标、间距与正文表面。Markdown 由
`@linnya/markdown-document-core/workspace-preview` 根据正式 Workspace
JSON 呈现，包括图片、图表、公式与引用编号；不再读取给 Agent 的 Markdown 文本。插件类型仍可提供只读详情组件，共用标题与正文容器。只读正文不装编辑 NodeView，内部链接不导航或递归展开。

`mountDocumentPreview({ element, documentId, projectId, mode?, widthPx?, blockId?, signal?, onReady? })`
是 Renderer 本地挂载口，DOM 与 signal 不过 IPC。带 `blockId` 时（行内引用指向一节或一段）只预览 Markdown 正文里的这一节，取法见 `functions/selectDocumentPreviewBlock.ts`，范围规则来自 `@linnya/markdown-document-core/references`；标题写成“文档 › 小节”，块已不在时正文换成一句说明，其他文档类型忽略这个参数。默认 first-screen 是一个露出后尺寸不再变的面板：高度取内容高度，最高 380（`DOCUMENT_PREVIEW_LAYOUT.firstScreenHeight`），短文不留空白；滚动区的最大高度就是这个值。首屏被截断或类型有自己的详情时，指针进入或键盘焦点进入预览后在原地换成全文（或挂上该类型的详情），多出来的下文在预览内滚动，面板不变高；没有“展开”按钮，也不在首屏排好后自动换全文（只是路过的悬停不为长文付整篇排版的开销）。首屏已是全文时移入不重排。全文不等整篇排完才换上：排到“当前滚动位置之下两屏”就原地替换首屏，其余的块在换上之后分批接着往下排，每批之间让出主线程（`deliverAtPx`，见 `@linnya/document-preview`）；5000 段的文档移入或被选中时也不出现超过 50 毫秒的停顿。续排失败与构建失败同样处理（撤下并显示失败提示），不把排了一半的正文当全文。内容换了回到首屏，除非指针或焦点还在预览里：正在读的全文被修改时原地换成新内容，新全文先排过当前滚动位置再换上，滚动位置不回到顶部。detail 模式用于已聚焦的近景，铺满消费方的容器、不限高，并跟随 Markdown [阅读排版](../../../domains/editor/features/reading-typography/README.md)的字号与字体：正文按“容器宽 ÷ 缩放”排版后整体放大回容器宽度，标题行保持原尺寸；first-screen、画布位图和导出不跟随。first-screen 模式下内容还没排好时显示与首屏同宽同高的占位骨架；消费方（行内引用浮层、Composer 引用）在首屏排好（onReady / `ready` 事件）前不露出浮层，占位只在读取较慢时可见。

滚动归本预览内部的滚动区，滚动条不占位。消费方的面板只限定高度并裁切（`overflow: hidden` 的纵向 flex 容器），不能自己再滚动：面板的滚动条会挤窄正文，触发按新宽度整份重排，底部淡出也会跟着内容滚走。正文统一 14px 并按容器宽度换行，Canvas 使用 ResizeObserver 提供的未变换卡宽，调整卡宽即时重排；宽度或主题变化时重建表面，新表面就绪前旧表面留在原处，不先清空（正文按构建信号释放自己，已显示的表面只经 disposer 释放）。正文呈现完成通知 onReady，Canvas 据此撤下位图。

正文图片的字节不随预览结果到达：`documentPreviewImageStore` 按（项目、文档、来源、档位）经 `document-preview:read-image` 取一次，转成页面内地址并计数共用，最后一个使用方释放时回收，读取失败不记住。Host 自己的预览和插件（经 `acquireDocumentPreviewImage`，如 Canvas 的卡片位图与选中详情）用的是同一份，所以同一张图在悬停、画布卡和详情之间只取一次。首屏只取首屏里的图；换成全文后一屏以下的图滚到附近才取。

Host 在懒加载前后核对当前项目，每个容器有独立所有权。当前目标、内文标签目标或插件状态变化会重新读取：同一目标读取期间旧内容留在原处，读完原地替换，内容没变（修订键相同）不重建；换目标或读取失败才撤下。关闭、取消或切换范围释放 DOM、图表与订阅，迟到转换不能写入新预览。旧 disposer 不会卸载同容器后来挂载的目标。

Canvas 相机、卡片选区与近景判定属于消费者；静态光栅与隐藏导出 worker 直接使用同一个 document-preview 表面，按卡高只构建可见前缀。首屏与全文共享字号、宽度、间距和内容规则。实际冷载与帧耗时必须在正式产物测量，业务测试不能冒充性能验收。

用户可见文案由本 workflow 的目录提供（`documentPreview.*`，owner `document-preview-workflow`，`app/main.js` 注册，中英文齐备）。失败分两类：范围或可用性不满足时抛 `DocumentPreviewUserError`，消息已按当前语言生成、可直接展示（Canvas 等消费者可以显示它；插件跨包拿不到该类，按错误名 `DocumentPreviewUserError` 识别）；其他异常（IPC、读取、转换）的原文只进日志，界面只给通用的“无法预览/打开/启用”提示。工作区的文件夹事件只在目标所在项目内触发重新读取，事件没带项目时按相关处理。

预览表面的外壳文字（无标题时的标题行、状态说明、打开按钮的无障碍名称）和正文里行内引用、参考文献等的语言，由 `@linnya/document-preview` 按传入的 `locale` 生成：Host 的 `ReadonlyDocumentPreview` 传当前界面语言，切换语言时表面原地重画；隐藏 worker 等不知道界面语言的消费方省略它，位图里的兜底字保持中文。插件不可用时的恢复按钮（“启用插件”“前往插件商店”）文字属于 App 插件目录（`plugins.contribution.documentType.recovery.*`）。输入框引用标签激活失败的提示同在该目录（`plugins.contribution.workspaceReference.error.*`）。
