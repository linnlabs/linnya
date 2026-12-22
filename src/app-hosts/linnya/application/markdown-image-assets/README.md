# Markdown 图片资产编排

该入口负责 Markdown 的会话图片准入、正文/Pending/历史归属与 Renderer 的资产读取。来源只接受当前 conversation 工作目录内的真实 PNG、JPEG、WebP；调用既有 physical reader、目录准入与 managed-image-ingress，不维护另一份图片存储。

`ResolveMarkdownImageSource` 只在 Markdown 图片块（`write_file` / `edit_file` 的 Markdown 来源）入口调用，收到的 `conversation:/` 是 Markdown 链接目标里的原样地址，因此按共享的 `normalizeMarkdownLogicalFileLocator` 逐段还原 percent escape（`%20`、`%23`、`%3F` 等），与 Conversation 文件链接共用同一规则；解码后再经过原有目录准入和物理读取。解码后出现分隔符、`.`、`..`、空段或 NUL 的地址按歧义路径拒绝；`%zz` 这类非法编码按文件找不到处理，不把 URI 异常透给用户。文件名本身含有字面 `%20` 时必须写成 `%2520`，只解码一次。工具参数里的普通 locator（如 `read_file`、CLI 参数）不是 Markdown 链接地址，不在这些入口解码。

用户把回答另存为文档时，`createAvailableConversationImageAdmission` 用同一个 resolver 取图，只改变失败的表达：地址不对、文件不在、读不到、格式不支持或超过上限时回答“没有”，由 Markdown 领域留下文字；存储与数据库错误照常抛出。对话编号来自回答所属的消息窗口，取图前先核对对话仍然存在，避免目录准入为已删除的对话重新建目录。对话目录的准入与删除共用一个生命周期，所以实例由 App owner 装配后登记，`workspace:create-document` 用到时才取。图片怎么落进正文见[图片规则](../../../../domains/markdown/features/image-content/README.md#回答另存为文档的图片规则)。

与即时采用图片的 `document-image-assets` 不同，文件写入先异步准备资产，然后在正文、Pending 和工具回执的同一 SQLite 事务里取得归属。注册成功但整批失败的无归属资产交由既有 GC 回收，不能直接删除可能被其他文档共享的字节。

`createMarkdownDocumentStore` 向 Markdown 注册数据库作用域的窄 ownership port。领域仅交付仍可恢复的 asset IDs，不读取 Asset 表；Host 复用 `document-assets` 的归属 adapter。所有生产写入入口必须使用此工厂，或在数据库初始化后绑定该 port。正文版本、块历史与 Pending 快照共同决定保留集；仅存在于已拒绝 Pending 的资产解除本入口的归属。文档生命周期继续复用统一所有权释放链。

Renderer 使用 `media://load/asset-image/` 加资产 ID 的 base64url 编码。Electron Main 在 App Server ready 后取得当前实例端口和 renderer token，仅转发固定的 `GET /api/v1/markdown/assets/images/:assetId/content`，禁止重定向；Main 不打开数据库。后端复用图片预览响应合同，先确认仍有文档归属，再经 verified-image 检查内容、哈希与存储边界。无归属返回 404、完整性失败返回 422、未知后端错误返回 500；协议网络故障记录资产身份与错误类型并返回 502，不把全部故障掩盖成图片丢失。不向 Agent 投影本地路径，协议不能读取会话路径或任意文件。新 SVG 准入与按引用读取像素不在本入口范围内。

复制给外部应用时，`resolveMarkdownImageFiles` 把图片地址换成本机文件路径（Renderer channel `markdown-images:resolve-files`）。这是“绝对路径不回 Renderer”的有意例外，准入与图片协议相同：`asset-image` 须仍有文档归属、账本状态为本地。复制从 AppData 根[逐段检查受管路径](../../../../features/system/media/functions/resolveManagedReadPath.ts)，账本地址及每次链接跳转都必须在当前数据库绑定的内容目录内，内容目录自身也要检查；`doc-image` 与 Desktop 共用[文档图片路径准入](../../../../features/system/media/functions/resolveDocImageInputPath.ts)。手动插入图片的复制请求只提供地址，以 `DocumentMedia` 为界。遇到越界链接时拒绝整次请求，即使目标不存在也不检查它。受管范围内的文件已删、地址格式无效或来源不支持时，该项返回 null，不下载、不猜路径。

业务验证见 `__tests__/markdownImageLifecycle.integration.test.ts`：真实文件、真实 ingress 与 SQLite 覆盖源文件删除、共享资产、Pending 决策、历史保留、来源越界和事务回滚。`src/electron-main/protocols/__tests__/documentImageProtocol.integration.test.ts` 另覆盖协议 → 已认证 HTTP → SQLite 归属 → 真实图片校验，不得只 mock 资产读取来代替进程边界验证。
