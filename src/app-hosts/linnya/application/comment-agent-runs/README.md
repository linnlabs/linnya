# 把评论交给 Agent

用户在评论里选一个 Agent，程序发起一次普通对话；运行结束后，每条讨论要么有回复，要么说得清为什么没有。

评论本身见 [评论](../../../../domains/comments/README.md)，那里不认识 Agent 和对话。对话怎么运行见 [Conversation Control](../conversation-control/README.md)，这里不另做一套。界面合同在 [`document-comment-agent-runs.ts`](../../../../../packages/schemas/src/document-comment-agent-runs.ts)。

## 发起

- Agent 名单与新建对话相同，包括当前未删除的自定义 Agent。用户主动点名不受自动委派范围限制。发起时按 `assignable` 再核对一次；界面按所选 Agent 的固定模型或当前对话主模型给出模型和思考强度，不可用时整次失败，不换别的模型。
- 权限档不设。没有单独选过档位的新对话跟随全局设置，与用户自己新建的一样；替它初始化反而会把当时的档位固定下来。
- 同一条讨论再交给同一个 Agent，接着原来的对话。换了 Agent、原对话已删除或正在运行别的内容、文档移到了别的项目，或一次交多条，都新建对话。
- 用户消息只放用户说的话：一条时是他在这条讨论里最后那句，多条时是界面传来的说明。文档在哪、说的是哪里、原文和之前的讨论放在 `document-comments` 围栏里，只在这一轮有效，不进历史。内容已删除的照样交，围栏里写明。
- 一条讨论同时只能有一个在处理。发起、停止和检查排成一队，两次点击几乎同时到，第二次也看得到第一次。

## 写回

| | 谁写回复 | 运行完成却没有回复 |
| --- | --- | --- |
| 交一条 | 程序把最终回答写成回复，作者是这个 Agent，带对话编号 | 最终回答没有文字时标“没有回复” |
| 交多条 | Agent 用 `linnya comments reply` 逐条写 | 没收到这个 Agent 回复的标“没有回复”，可以单独重试 |

一条时不让 Agent 自己写回复：它本来就要给出最终回答，再调一次命令会得到两份。

程序写的回复编号由运行编号推出。写完回复、还没记下就退出，下次再写会得到“编号已存在”，不会重复。

讨论被删掉时停掉运行、不写回；一批里还有别的讨论在，运行继续。文档进了回收站，它的评论看不到，按删掉处理。

## 状态从哪里来

表 `comment_agent_runs` 只记每条讨论最近一次交给了谁、用哪段对话哪次运行、有没有了结。进行到哪一步从 [运行事实](../conversation-activity/README.md) 现读，不另存：用户在对话里点“继续”，同一次运行会接着跑完，另存的状态就错了。所以显示失败或停止的那条，用户在对话里继续并跑完后仍会写回。

| 运行事实 | 界面 |
| --- | --- |
| 运行中，或已完成但还没写回 | 正在处理 |
| 等批准、等回答 | 需要你处理 |
| 用户停止或暂停 | 已停止 |
| 模型等出错 | 失败 |
| 退出应用前统一暂停的，或没来得及暂停、启动恢复时收口的 | 失败，应用退出时中断 |

## 什么时候检查

听三路变化：运行、命令审批、文档与评论。50 ms 内合并成一次，不轮询。启动后先补一次，上次退出前后完成的运行在这时写回。

最终回答读自对话的显示数据。旧对话的显示数据重建期间读不到，不写空回复，等下一次变化；重建完成没有通知，所以界面来读列表时，发现完成了却没写回的也会再查一次。

状态变化沿用 `workspace.comments.updated` 通知界面，只在状态真的变了时发。

## 目录与验证

- `definitions/`：记录、存放处接口和需要的端口。
- `functions/`：状态换算，标题、用户消息与回复正文，围栏内容。
- `orchestration/createCommentAgentRuns.ts`：发起、停止、读取与监听；`settleCommentAgentRuns.ts`：写回、核对和清理。
- Host 装配：[接上工作区、评论和对话](../../adapters/comment-agent-runs/createWorkspaceCommentAgentRuns.ts)、[表](../../adapters/persistence/comment-agent-runs/commentAgentRunSchema.ts)、[界面请求](../../adapters/backend-renderer-requests/orchestration/registerCommentAgentRunRequests.ts)。

```bash
pnpm exec vitest run src/app-hosts/linnya/adapters/comment-agent-runs
```
