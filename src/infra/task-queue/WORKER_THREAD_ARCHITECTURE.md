# 受管 Worker 队列

`WorkerThreadQueue` 只持有线程、任务快照、消息和取消生命周期。业务状态不进入通用队列；`settled` 表示线程已退出且所有 Host 推理请求已停止，不等同于 completed/cancel ack。

新插件通过 `addJob(id, data)` 显式提交作业身份，业务 payload 原样进入 Worker；旧 `addTask(data)` 只从既有 `taskId` 提取 ID 后委托相同入队实现。既有 Audio/Worker 事件与字段保持兼容。

Host `QueueManager` 只装配 AudioProcessingQueue。知识库的摄入、图谱抽取和图谱索引已经由[官方插件](../../../packages/plugins/knowledge/README.md)独立拥有，插件停用不能 shutdown 音频队列。

音频队列为每个请求启动一个独立线程，随请求传入可跨线程传递的 `AbortSignal`。关闭时取消待启动请求，通知活动线程在同步原生调用返回后中止解码和写盘，等待线程真实退出再向调用方报告取消，随后可重新初始化队列。禁止在 Opus 加载期间强制终止线程，否则可能使整个 App Server 异常退出。

插件通过 `@plugin/backend/workerQueue` 创建自己 artifact 下的队列，不能传任意路径、raw Worker、环境或 Host 服务。
自己管理线程生命周期的插件用 `@plugin/backend/workerThread`。

App Server 的 stdout 只承载控制协议帧。Host 与插件的所有 Worker 都经 `diagnosticOutputWorker.ts` 的
`createDiagnosticOutputWorker` 创建，固定把线程 stdout/stderr 转到诊断流；ESLint 禁止在 `src/` 与插件 Backend
里直接从 `node:worker_threads` 取 `Worker`（测试除外）。
正式 Host `plugin-runtime.worker.cjs` 先在受限 artifact 范围安装依赖解析，再加载目标 Worker；原生 SQLite、PDF.js、Canvas、Sharp、Jieba 由 Host 现有生产依赖提供。
Worker 内联的数据库口只打开被冻结的工作区连接，不能迁移或选择任意数据库路径；模型请求经现有消息通道返回 Host，目录与凭据不进入插件。

`resolveQueueWorkerRuntime` 检查 Audio、插件 bootstrap 与字段改型三个 Host 产物。字段改型线程由工作区 Host 按需创建，与音频及插件队列独立。开发启动等待这三个文件，三个知识库 Worker 的产物就绪由插件 package metadata 的 requiredOutputs 管理。
