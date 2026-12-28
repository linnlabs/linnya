# Registered Process Execution

## 定位

这里提供两种一次性执行入口。无对话程序由 Host 核准命令和权限，使用平台进程树端口执行，统一收集有限的错误摘要、退出码、结束信号、超时和停止结果。它没有交互式终端、会话和长驻句柄。

原有 Plugin CLI 入口是一次性 Node 进程执行边界。它维护固定 argv、cwd 和错误合同，不是 Shell/process runtime，也不提供 PTY、长期 handle、Windows Job accounting 或 raw byte artifact。

## 允许的调用链

Plugin CLI host → 插件 parser → process port → 既有结果投影。插件 ID、argv 前缀、cwd 和模块来源由 host 固定；模型不能把 launcher 变成任意外部命令。

## 生命周期

创建后只允许一次 start；根进程退出、停止请求和错误分别投影，调用方不能只看 child `exit` 就宣称业务完成。该兼容 feature 的输出/停止逻辑不得被复制到 Shell owner。

## 维护注意

Agent 调用插件领域命令走正常 Shell execution：Shell 进程树只包含极小原生 facade，当前 App 内的插件
invocation 是父 execution 的受管子活动。不得在本兼容 feature 或插件内增加第二套进程 owner。人、开发脚本
和 CI 的 standalone CLI 若需要整树清理或 PTY，才应评估复用公共进程底座。

## 测试

覆盖参数严格校验、目录越界、根退出、停止请求、启动失败和错误分类，并确认 Shell production scope 没有反向引用此兼容 feature。

## 受管进程收尾

根进程退出、确认整棵进程树为空、归还平台资源是三个独立结果。启动回滚、超时、输出超限和取消都要保留这几个事实。平台不能确认树为空或归还资源失败时，向宿主交付 OwnedCommandCleanupError，错误明细留给宿主日志。调用方根据树状态决定是否允许继续自动派发。不能根据停止请求已接受推断进程已退出，也不能根据进程结束推断业务提交失败。
