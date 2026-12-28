# 全局通知

宿主和插件共用一个通知区。通知只传达用户还不知道、又会影响下一步的事。保存成功、列表已经移除的条目等可见结果不用重复提示。复制按钮就地显示反馈，见 [Renderer UI](../../../../packages/renderer-ui/README.md#通知展示)。

## 调用与时长

宿主使用 `useNotificationStore` 的 `show`，插件通过 [Workspace Runtime](../../../../packages/plugin-host-contract/README.md) 的 `showWorkspaceNotification`。业务负责本地化文案，按顺序传入文字、类型和可选的 `WorkspaceNotificationOptions`。宿主省略类型时为 `info`。第三参不接受时长。

| 类型 | 自动关闭 | 关闭按钮 | 读屏角色 |
| --- | --- | --- | --- |
| 成功 `success` | 4 秒 | 无 | status |
| 说明 `info` | 4 秒 | 无 | status |
| 提醒 `warning` | 8 秒 | 有 | status |
| 报错 `error` | 10 秒 | 有 | alert |

- `action` 只提供按钮文字 `label` 和回调 `onClick`。操作先移除原通知再执行回调，重试失败时可以再次报告。点关闭不执行操作。
- 用户内容未保存等需要用户处理的报错设 `persistent`，保留到关闭或操作。其他类型始终自动关闭。宿主可以用返回的标识撤回已解决的提示，例如插件重新加载成功。
- 有明确重试目标的报错使用 `recoveryKey`，自动保留到关闭、操作或问题解决。宿主调用 `hide`、插件调用 `hideWorkspaceNotification`，传入同一键。按操作和发起时的对象身份取键，不使用文案、当前选中项或可变名称。[跨入口键](./functions/recoveryKeys.ts)由宿主和插件共用。
- 鼠标悬停或任一内部按钮持有键盘焦点时，暂停本条倒计时。两者都离开后按剩余时间继续。

## 排列与去重

通知区与确认框同层，高于设置窗这类弹窗：在弹窗里删除、保存失败的提示和“撤销”必须看得见、点得到。它在 DOM 里靠前，确认框和菜单仍盖在它上面。

[布局规则](../layout/functions/notificationPlacement.ts) 让整个通知区避开右侧对话、文档底栏，以及对话居中且没有右栏时由对话域上报的底部输入区。最多同时显示三条，最新一条在下方。满员时移除最早会自动关闭的通知。三条都要处理时，后续保留报错按顺序等待空位，短提示丢弃，不延迟补弹。

同一恢复键的报错原位更新原因和操作，不同目标即使文字相同也各自保留。撤回也覆盖候补和停机时隐藏的报错。其他通知的文字、类型、操作文字及回调相同才合并。相同按钮文字可能对应不同文档，调用者需复用同一回调才能合并。重复的短提示移到下方，保留交互状态并重新计时。待处理报错不降级、不移到候补区。

后台停止或重启期间，顶部状态条接管错误。已有临时报错清除，新报错不入队，恢复后不会补弹。停机前尚未处理的保留报错暂时隐藏，恢复后仍能处理。其他类型照常工作。

## 实现边界

- `definitions/` 声明时长和条目，`functions/notificationQueue.ts` 处理合并、淘汰和可见顺序。
- `store/` 同步更新队列、暂停和后台状态。`errorRevision` 供打开流程判断处理器是否已提示具体失败。保存用 `hasFailureSince` 只核对本次目标新产生的报错，撤回旧报错和其他文档失败都不影响判断。
- `orchestration/startNotificationAutoDismissal.ts` 监听后台状态，为每条短提示独立计时，应用卸载时释放监听与计时器。
- `ui/GlobalNotificationBar.vue` 是宿主唯一的渲染入口。公共 `NotificationBar` 拥有展示、操作和关闭按钮，业务不另画浮层。
