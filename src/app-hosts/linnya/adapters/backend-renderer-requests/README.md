# Backend Renderer Requests

这里承接既有 Renderer `ipcRenderer.invoke(channel, ...args)` 的 Backend 业务入口。业务 handler 在
App Server 进程注册，Electron Main 只向已登记 channel 转发 data-only 参数；不传 `IpcMainInvokeEvent`、
`WebContents`、数据库对象或 Backend runtime owner。

注册表拒绝重复和未知 channel。跨进程 value codec 显式支持 JSON 基础值、`undefined`、`bigint` 与
`Uint8Array`/`ArrayBuffer`，拒绝函数、类实例和循环引用。它只是保持现有 Renderer API 的宿主 adapter，
不是新的插件接口，也不能用于调用任意 App Server method。

内部传输协议为 v3，Desktop 与 App Server 必须来自同一构建。纯 JSON 值经完整的有限数、普通对象、循环、深度和节点预算校验后，使用单个 `kind: json` envelope，不逐节点包装；含 undefined、bigint 或二进制的值继续使用 tagged 合同，不能静默转换。用户对象自身的 kind 字段位于 envelope 内。

文档会话可在读取时声明接受 UTF-8 JSON 字节。返回端先对完整响应执行原有 JSON 准入和节点、深度预算，再把快照作为一个二进制值传输，避免 Electron Main 和隔离上下文逐对象复制。没有声明、包含扩展值和失败的响应保留原形式。工作区网关解码后继续校验版本与修订，编辑器对正文进行严格解析。

小请求和结果直接走有界 JSON RPC。超过内联上限，或含有 64 KiB 以上字符串/二进制 leaf 时，改走
AppData 私有 mailbox；大 leaf 独立写入权限收紧的文件，RPC 只携带 operation id、随机 token 和提交事实，
避免在 Electron Main 对 50 MiB Slides 模板做同步 base64。纯 JSON 大值可整体写入一个受预算约束的 JSON 文件，避免 metadata 随字段数量膨胀；读取后仍执行准入。Desktop 调用结束后只清理本轮随机目录。

本目录有两个入口：`index.ts` 是 Electron Main 与 App Server 共用的传输、codec 和注册表合同；`app-server.ts` 只转出 `registerCoreBackendRendererRequestHandlers`，只能由 App Server 进程引用。两者不能合并，否则 Main 取传输合同时会把数据库、插件与全部业务 handler 打进主进程包，`build:main` 的主进程包边界检查会失败。

`registerCoreBackendRendererRequestHandlers` 已把 Workspace、Agent 配置、Todo、知识库关联、Markdown、
AudioBlock、BlockHistory、Web Search/Web Read 配置、插件安装/启停/诊断和已启用插件的 `plugin:invoke`
注册到同一 App Server
registry。Web 设置与凭据由 App Server 的统一文件存储持有，读取和保存均不经过 Desktop 凭据 RPC。部分纯 Node handler 和初始化器仍位于 `electron-main` 历史目录，这是待按
domain/feature 逐步归位的物理目录债务，不代表它们运行在 Main，也不允许新的 Backend 代码继续放入该目录。

会话文件 `resolve/reveal` 也由 App Server 执行路径准入；`reveal` 在 conversation 删除屏障内通过窄
Desktop file-reveal RPC 调用系统文件管理器，绝对路径不会返回 Renderer。

`markdown-images:resolve-files` 是这条规则的有意例外：复制给外部应用时图片要写成本机文件路径，路径会进用户自己复制的文字。范围只限界面本来就能显示的图片（受管资产仍有文档持有、手动插图在文档媒体目录内）。手动插图的越界链接会拒绝请求，真实缺失或不支持的地址返回 null。准入规则见 Host `application/markdown-image-assets/README.md`。

文档引用请求由 document-references owner 处理；`document-references:backlinks` 与候选/身份解析采用相同 typed request 准入，当前项目校验先于已有反向索引读取。Preload、SDK、协议 shim 只透传该有界只读能力，不跨域查询正文或扩大插件管理权限。

Main为每次主文档加载分配opaque会话UUID，主框架的非原地导航、渲染进程丢失和销毁通过Desktop专用RPC释放它。该RPC不登记成Renderer可调用channel。plugin:invoke通过上下文单独取得Host创建的AbortSignal，不接受业务payload代填身份；插件拿到的事件由 `registerPluginInvokeRequest` 经 `createPluginRendererEvent` 创建，另带行动账本登记口（执行者是用户，项目按文档位置得出）；旧会话释放不会取消新一代。大mailbox加载前登记上下文，投递前复核取消，避免关闭后创建孤立视图。普通历史IPC registrar仍使用undefined event，Backend从不接收WebContents。

Electron Main 对同一个 WebContents 只注册一组导航、进程丢失和销毁监听。各请求完成时从当前会话注销取消控制器；导航取消在途请求，主文档换代、进程丢失或销毁时同时卸下监听并释放会话。

定时任务 handler 使用 `@app/schemas/scheduled-tasks` 校验请求与结果。对话末尾的定时任务变更卡片从同一请求注册表读取，按会话和根运行身份关联。
