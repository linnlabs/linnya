# Desktop 本机文件链接

[插件合同](../../../../packages/plugin-host-contract/README.md#桌面本机文件链接)只提供链接、状态、打开与定位。受信插件共享 Renderer，宿主能识别装配和主窗口，不能在同一页面证明某段 JavaScript 属于哪个插件。

1. [隔离 Preload](../../preload/modules/local-file-links-preload.ts)消费当前点击或 Enter、空格激活。文件移交要求可信 drop / paste 沿路命中已绑定元素。仅提取事件自带的磁盘路径，缺失时回报 `no_disk_items` 或逐项 `no_disk_path`。两个专用频道都不在通用 IPC 白名单。
2. [Main 入口](../../ipc/handlers/plugins/local-file-links-ipc.ts)冻结调用窗口、数据工作区和受管根，复核 [App Server 装配](../../../app-hosts/linnya/plugin-registry/localFileLinksAdmission.ts)。[本机记录](./grants.ts)在 profile 内按工作区和插件分开保存地址与真实目标的摘要，不写 Workspace。停用不能调用，重新启用可沿用本机记录，卸载时清除。导入与 Agent 写入不授权。
3. [政策](./pathPolicy.ts)集中定义授权来源和直接打开类型。受管数据、profile、特殊文件和有歧义的 Windows 路径不接纳。首次拖入或粘贴 UNC 需要确认。[检查目标](./inspectTarget.ts)在查元数据前比对真实路径。链接改指要重新批准，同一真实路径上的文件替换按路径处理，不追踪卷身份。
4. [查询编排](./localFileLinks.ts)按输入顺序返回，单批最多 128 项、每地址 4096 UTF-8 字节。批内去重，状态缓存 5 秒，刷新绕过缓存。[队列](./probeQueue.ts)最多 4 项实际在途、256 项等待，2 秒后交付已完成的部分。超时不释放尚在执行的槽位。只查询元数据，不枚举文件夹。
5. 打开与定位都要重新检查。打开普通文档时检查扩展名和文件头。未知类型、应用包和执行类目标只能另行定位。macOS 通过具体文件 URL 查关联。Windows 的 Electron 协议查询不能证明具体文件关联，系统失败统一返回 `os_open_failed`，Windows 桌面行为需在真机验证。交给默认应用后，文档内容处理由系统与应用负责。
6. 手动确认路径时，原生对话框只弹一次。文案跟随当前界面语言，插件名取自 manifest 的 `name`，与插件商店一致。对话框显示路径数量和至多 8 条路径。Main 的请求异常日志记录操作和错误标识，省略路径及原始错误消息。

[模块场景](./localFileLinks.integration.test.ts)覆盖真实临时目录、假卷、慢盘、手势和 Shell。桌面验收用独立隐藏探针和无害文件，另查系统选择器、文件粘贴、实际打开和定位。
