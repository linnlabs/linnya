# 独立 Markdown 编辑表面

本 feature 拥有可嵌入文档的 Markdown 表面与正文转换。外层文档拥有身份、内容版本、草稿保存和撤销归组；表面不读取 Workspace file store，也不启动 Markdown 文档会话。

插件通过 `@plugin/renderer/embeddedMarkdownEditor` 的 `createEmbeddedMarkdownEditor` 创建一个绑定容器的句柄；输入/输出都是 `@app/schemas` 的 JsonValue。正文由生产 ProseMirror schema 严格校验，未知节点/marks/attrs 不会被静默丢弃。替换失败保留当前内容，程序替换不触发用户更新回调。外层关闭时必须 destroy 句柄。

切换可编辑状态不触发正文更新。惰性挂载的调用方可能先同步可编辑状态，再替换初始正文，不能把此时的占位内容写入外层草稿。用户实际删空正文仍会触发更新。

`onBlur`表示焦点离开整个挂载容器；标签等可聚焦NodeView之间的内部焦点转移不结束编辑。Host通过容器focusout观察这条边界，避免先清除外层草稿、卸载节点而吞掉标签的点击；从内部控件再离开容器仍会通知保存，销毁时先移除此通知。

正文扩展由 `@linnya/markdown-document-core` 唯一提供，独立 Markdown 文件、嵌入表面与后台 Worker 共用标准 doc/paragraph 模型。嵌入表面使用相同的纯内容呈现，独立文件编辑器只在域内工厂补代码与 HTML NodeView。它不使用 Workspace rootBlock 身份或 Pending revision 协议。额外的通用正文能力先进入该 owner，不允许插件任意替换编辑器扩展。

`parseEmbeddedMarkdown` / `serializeEmbeddedMarkdown` 在同一组扩展上转换，不创建 Editor 或挂载 DOM；Renderer 门面只转发 portable core；Backend 消费者直接消费该公开包，不能深导入 Renderer。

验证使用 `__tests__/embeddedMarkdown.integration.test.ts`，覆盖独立表面互不污染、真实 Markdown 往返、非法替换保护、只读与编辑切换。Host facade 的 provider、浏览器 protocol shim 与外部模块映射必须一起维护。

异步插图可调用 `captureInsertion(point?)` 保存一个随正文事务映射的插入锚点，准备完成后一次插入结构化节点。传入视口坐标（如外部拖放落点）时按 ProseMirror `posAtCoords` 定位纯插入点，不覆盖当前选区，落在编辑器内边距或正文下方空白时落到文首/文末或同行内沿；未传坐标或坐标不可映射时沿用当前选区书签。替换正文或销毁表面会取消未完成锚点，不能把迟到的图片插入下一份文档。`insertContent` 与锚点插入都先做同源严格 schema 校验。`resolveImageSource` 只把持久 src 投影为临时可显示地址，NodeView 不改 JSON；图片身份继续由调用方的资产归属与提交事务拥有。

外层视口可通过可选`onNavigate`接收正文内捏合/Cmd滚轮与空格/中键拖动意图。普通滚动停留在正文内，拖动不转移焦点或结束编辑。Space正常输入立即发生；仅在真实拖动达到3屏幕像素时，把这次按住Space产生的事务步骤映射穿过后续输入后反转，不调用全局undo、不替换整个文档、不延迟键盘输入。重复Space、替换选区和Markdown输入规则属于该次输入；平移开始后，本次仍按住的Space默认输入被取消，直到Space松开，先松鼠标也不恢复重复输入。未达到拖动阈值的长按仍正常输入；IME开始、切卡、只读切换与销毁会释放临时手势。

按键/指针状态参考[tldraw input handling](https://tldraw.dev/sdk-features/input-handling)，正文内部使用ProseMirror公开Step/Mapping处理位置，插件合同不暴露Editor或ProseMirror对象。

## 表格单元格块编辑限制

嵌入编辑器（画布文字卡等）的表格单元格不再新建 Markdown 无法完整表达的块。单元格 schema 仍是 `block+`，存储与持久化校验没有收紧：旧卡片里已有的列表、代码块、公式块、标题等照常打开、内容不变，也仍可继续编辑。只在编辑入口拦截会新建这些块的操作，是因为收紧 schema 会让旧正文无法通过严格校验，整张卡片变只读；哪些块能由 Markdown 完整表达统一由 `@linnya/markdown-document-core` 的 `isPortableMarkdownTableCellBlock` 判定（只有段落和图片），编辑限制与后端保留旧格子的规则共用同一份名单。

规则由 `shared/markdown-content` 的纯判断/转换与扩展接线组成，只接入嵌入编辑器；本地 Markdown 文件编辑器没有接入：

- 输入规则：光标在表头或普通单元格内时，会生成不允许块的块级输入规则（列表、任务项、标题、引用、代码块、分割线、块公式）返回 `null`，输入字符原样留在段落里；加粗、行内代码、链接、行内公式等行内规则不受影响。表格外照旧触发。
- 快捷键：列表、任务列表、标题、引用、代码块快捷键在选区任一端落在单元格内时不执行；光标已在同类旧块里时仍可取消格式或切换标题级别。全选跨过整张表时，只拦截会走进格子改段落的标题和代码块，列表和引用仍按要求包外层块。代码块 Enter、Backspace、方向键和列表 Enter、Tab 等其他按键保持原样。
- 粘贴：按最终落点处理。落在单元格里的片段会把不允许的块转成文字；带 `vscode-editor-data` 的粘贴也按纯文字处理，不再建代码块。片段只是某一段里的文字时（例如从列表项或标题里复制几个字），直接当普通文字放入，不补列表符号，也不提示。落在表格外但片段表格的格子里有不允许的块时，只转换格子内容，表格外的列表等保持原样；没有需要转换的内容时返回 `false` 走原有路径。片段顶层本身就是表格或格子时仍用表格插件的网格粘贴，避免变成嵌套表格。转换是一次撤销，普通替换保留原生粘贴 meta 和滚动，并只提示一次。
- 拖放：会把不允许块放进单元格的拖放（包括从应用外拖入含这类格子的表格）直接拒绝、不改文档、保留来源并提示一次；图片仍可拖进格子和在格子间移动，旧表格整张在表格外移动照旧。
- 转换规则：标题/引用保留文字和行内样式；列表每项一段并按实际序号加 `- `、`1. `、`[ ] `、`[x] `，嵌套项继续往下排不缩进，多段项仅首段带前缀；代码块逐行成段并保留空行；公式块转行内公式（换行变空格）；分割线变 `---`；HTML 块逐行成段；嵌套表格每行一段、列间用制表符、格内多段用换行；图片、行内样式、链接和文档引用保留，未列出的块有行内内容转段落、否则展开子块，不静默丢内容。

粘贴与拖放的区别是有意为之：粘贴是替换当前内容，可在单元格目标下把不允许块降级为文字；拖放会移动来源内容，若把块塞进单元格或把带复杂格子的外部表格拖入会破坏结构，因此整体拒绝并保留来源。提示文案由编排层传入 `showWorkspaceNotification`，中英文在 `definitions/editorMessageCatalog.ts`。
