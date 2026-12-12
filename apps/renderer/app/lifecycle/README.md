# Renderer App 生命周期

冷启动时，[Renderer 入口](../main.js) 在静态依赖求值后、创建 Vue 应用前让出一次主线程，避免模块初始化和整棵组件树首次挂载占用同一个长任务。应用装配、主题应用和挂载仍按原顺序执行，窗口揭示继续走[首帧握手](../../../../src/electron-main/app-lifecycle/README.md)。复测时同时看页面起点到首帧就绪和浏览器首次内容绘制，主题应用到首帧的测量不包含这次让出。

这里承接跨页面的 renderer 根生命周期，不把保存规则塞进 `App.vue`。当前窗口关闭编排无条件调用 file-manager 的 `before-unload` 保存钩子，再把真实结果投影为 `ready / save_failed`：即使页面没有 dirty 标记，录音等外部状态也必须有机会停止并落盘。失败或异常都保持窗口，主进程不能用 timeout 猜测成功。

App 根组件在任何插件初始化等待前注册监听并声明 renderer 就绪。preload 为每个 document 生成独立页面会话，renderer 回应原样携带主进程给出的唯一请求编号；Renderer 通过 browser-safe 公共说明符 `@linnya/app-lifecycle-contract` 消费协议，canonical owner 仍是 `src/shared/app-lifecycle/definitions/windowCloseProtocol.ts`。

退出前要用户决定的事由 `ui/WindowCloseDecisionHost.vue` 弹窗询问：收到主进程的询问后新挂载一个确认框（排在其他确认框之上），画出来后回报，再交回返回或继续；Enter 和 Escape 都是返回。主进程改用系统框时会要求收起，收起后不再回答。

窗口恢复沿用完整的页面启动、插件注册与文档导航。应用在首帧握手前订阅 `onWindowRendererRecovered`，收到恢复信号后按当前界面语言显示一次非阻塞提示。普通启动或手动刷新不提示。重载不从旧页面重建编辑器或找回未保存内容。

进程停止、App 退出和命令 owner 收口不属于 renderer；renderer 只报告保存结果并等待 Main 的 typed shutdown 请求。
