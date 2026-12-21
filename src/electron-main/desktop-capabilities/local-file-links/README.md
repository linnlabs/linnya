# Desktop 本机文件链接

[插件合同](../../../../packages/plugin-host-contract/README.md#桌面本机文件链接)只提供链接、状态、打开与定位。受信插件共享 Renderer，宿主能识别装配和主窗口，不能在同一页面证明某段 JavaScript 属于哪个插件。

1. [隔离 Preload](../../preload/modules/local-file-links-preload.ts)消费当前点击或 Enter、空格激活。文件移交要求可信 drop / paste 沿路命中已绑定元素。仅提取事件自带的磁盘路径，缺失时回报 `no_disk_items` 或逐项 `no_disk_path`。两个专用频道都不在通用 IPC 白名单。
2. [Main 入口](../../ipc/handlers/plugins/local-file-links-ipc.ts)冻结调用窗口、数据工作区和受管根，复核 [App Server 装配](../../../app-hosts/linnya/plugin-registry/localFileLinksAdmission.ts)。[本机记录](./grants.ts)在 profile 内按工作区和插件分开保存，不写 Workspace。停用不能调用，重新启用可沿用本机记录，卸载时清除。导入与 Agent 写入不授权。
3. [政策](./pathPolicy.ts)集中定义授权来源和直接打开类型。受管数据、profile、特殊文件和有歧义的 Windows 路径不接纳。首次拖入或粘贴 UNC 需要确认。每个地址最多 4096 UTF-8 字节。

## 同意与绑定

工作区启动时加载当前工作区的授权文件。键为规范地址的 SHA-256 摘要，旧记录中的真实路径摘要继续表示已绑定，`null` 表示已同意未绑定。缺少键表示未授权。`queryAuthorizations` 从内存按输入顺序返回 `bound`、`unbound` 或 `unauthorized`，不解析受管根或目标，不调用文件系统。

`confirmPaths` 和授权统计每批最多 10,000 项。确认只检查路径策略和来源，去重并过滤两类已有授权。仅有新增地址时才弹一次原生框，显示新增数量和至多 8 条路径。文案跟随界面语言，插件名取自 manifest 的 `name`。用户同意后只记地址，文件或卷暂时不可用也不丢失同意。选择、可信拖放和粘贴仍在当场探测成功后绑定，每批最多 128 项。

[检查目标](./inspectTarget.ts)时，尚未绑定的地址先用 `lstat` 检查原路径的最后一段。云盘目录和 macOS 的 `/tmp` 等入口本身常是符号链接，文件系统也可能还原名称的大小写。按完整路径字符串比较会误拒这些文件。末段本身是符号链接时则可能指向用户没有选过的其他文件，此时不跟随链接，保留未绑定的同意。普通文件和目录通过真实路径的受管范围检查、探测成功后，绑定 `realpath` 返回的目标。

首次探测遇到末段符号链接、已绑定地址的真实目标与原摘要不符，都会返回 `unreachable/target_changed`，原授权保持不变。界面应提示用 `pick` 重新选择文件，重复确认会跳过已有授权。只有未授权的地址才需要 `needs_authorization` 提示。同一真实路径上的文件替换按路径处理，不追踪卷身份。

## 状态和系统操作

[查询编排](./localFileLinks.ts)按输入顺序返回，单批最多 128 项。批内去重，状态缓存 5 秒，刷新绕过缓存。[队列](./probeQueue.ts)最多 4 项实际在途、256 项等待，2 秒后交付已完成的部分。超时不释放尚在执行的槽位。缺失、卷未连接、访问受限和超时均按实际状态返回，保留未绑定的同意。查询不枚举文件夹，不读文件内容。`ready.openMode` 按目录类型及原路径和真实路径的扩展名预判直接打开或仅定位，理由为 `executable` 或 `unsupported_open_type`。

打开与定位都要重新检查。打开普通文档时额外检查文件头和系统关联。未知类型、应用包和执行类目标只能另行定位。macOS 通过具体文件 URL 查关联。Windows 的 Electron 协议查询不能证明具体文件关联，系统失败统一返回 `os_open_failed`，Windows 桌面行为需在真机验证。交给默认应用后，文档内容处理由系统与应用负责。Main 的请求异常日志记录操作和错误标识，省略路径及原始错误消息。

[模块场景](./localFileLinks.integration.test.ts)覆盖真实临时目录、假卷、慢盘、手势和 Shell。桌面验收用独立隐藏探针和无害文件，另查系统选择器、文件粘贴、实际打开和定位。

[对话文件打开](../../../app-hosts/linnya/application/file-link/README.md)复用普通文档扩展名清单与执行文件头检查。只有对话的显式打开入口额外允许 `.html` 和 `.htm`。插件本机文件链接继续使用自己的授权和打开策略，不能借用这一例外。
