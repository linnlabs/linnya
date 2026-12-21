# Conversation Lifecycle Use Case

## 1. 为什么需要 use case

清空目录、删除对话涉及 conversation-files、Commands owner、Flow、History、审批、卡片事实和 EventStore。任何一个 domain 都不应该知道其他 domain 的删除顺序，因此把跨 domain 的生命周期放在 App Host use case。

## 2. 公开用例

| 用例 | 语义 |
| --- | --- |
| `requestWorkDirectoryClear` | 只清空当前对话工作目录，保留聊天和 durable UI 事实 |
| `requestDeletion` | 完整删除工作目录、专属 artifact、批准、卡片事实、对话事实和 identity metadata |
| `recoverPending` | 启动时恢复尚未完成的 cleanup job |
| `stopConversationActivityAndWait` | 停止 Flow/Commands owner，并等待事实收口 |

## 3. 固定顺序

```text
短 gate：检查冲突 → 写 cleanup job → 写 stopping tombstone
释放 gate
停止 owner/Flow，等待 tree empty、output drain、audit drain
按操作类型删除目录和持久事实
全部成功 → complete job；失败 → 保留 job + diagnostics
```

gate 只保护 admission，不在 gate 内等待进程或删除文件；否则新命令和删除会互相等待。cleanup job 是跨重启的真源，内存 gate 只是加速器。

## 4. 不变量

- gate 按 conversation 分区，另一对话不受影响。清空、删除、重试与启动恢复在短 gate 内领取执行句柄。同一任务和操作共享结果；清空升级为删除时，完整删除等旧执行者退出后再开始。最后在短 gate 内解除持久屏障，此后准入的新文件属于下一轮。
- cleanup job id 每代唯一且不可复用，迟到 worker 必须拒绝。
- History repository 不能绕过 use case 直接删除事实。
- 删除期间不允许新的 command reserve、approval claim 或目录 materialize。
- 专属工具输出、命令输出与证据文件由 `ConversationArtifactsDeletionPort` 在 owner 停止后清理；精准清空工作目录不执行此步。共享 asset 仅释放事实引用，回收仍归 asset owner。
- 失败要可观察；不能把“目录删除失败”伪装成对话已删除。
- 完整删除在最后解除持久屏障的写事务内结束该对话的记录领取。此时对话事实可能已在前一轮删除，按清理任务中的对话 ID 查领取。目录、元数据或事实删除失败不改变领取。记录写入失败时屏障与所有领取一起回滚，重试和启动恢复共用此步骤。单独清空工作目录不结束领取。见[记录的来源与回收](../../../../domains/semantic-layer/README.md#记录的来源与回收)。

## 5. 异常和人工恢复

仍有领取的记录容器必须能找到已启用的文档类型，才能同时恢复相关字段。缺失或停用时，Host 在日志中记录容器类型与 ID，保留领取与待处理任务。重新启用插件后可重试或在下次启动时恢复。此前已经提交的对话事实删除不会回滚。

Windows 文件锁、权限不足或损坏文件系统可能让 `fsp.rm` 永久失败。实现必须保留失败 job、失败次数和最近原因，并由产品界面提供“清理失败，需处理”的出口；在没有明确恢复合同前，不应无限重试并让用户完全看不到原因。

## 6. 测试门禁

集成/E2E 覆盖活动命令删除、重复删除、精准清理升级、迟到 admission、跨重启恢复、清理失败、另一对话并发以及 App end。不要用单独 Renderer 测试证明后端删除已完成。

[后台送达](../conversation-delivery/README.md)以 `requireExisting` 通过原准入门。清理作业和身份检查都在目录发布之前进行，禁止等待删除结束后把原目标当成新草稿。派活关系及队列按 EventStore 外键随对话清理。
