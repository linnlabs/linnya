# 决策卡

Agent 有了方案、推荐和可看的材料，需要别人拍板时，提交一张决策卡。卡片属于提出它的对话和那次根运行，提卡不暂停运行：Agent 可以先按说明继续，也可以结束本轮等答复。答复由送达能力送回原对话的下一步。

与相邻机制的分工：

| 机制 | 用途 |
| --- | --- |
| `ask` 工具 | 当场要一条信息或偏好，暂停本次运行等用户回答 |
| 命令审批 | 一次受限命令能不能执行 |
| 决策卡 | 有预览和推荐的方案选择，需要留下记录 |

选了决策卡的某个选项，不等于批准命令，也不等于验收任务。送给模型的答复文字会写明这一点。

## 目录

- `definitions/`：用例接口、存储与材料读取端口。卡片合同在 `@app/schemas/conversation-decisions`。
- `functions/decisionRules.ts`：谁负责、能否作答、材料是否变化、替换与撤回。纯函数。
- `functions/decisionAnswerDelivery.ts`：把答复变成一条送达登记。
- `orchestration/createConversationDecisions.ts`：在一个事务里完成读取、判断、写入和登记。

持久化在[决策卡存储](../../adapters/persistence/conversation-decisions/README.md)，材料读取与装配在 `adapters/conversation-decisions/`，Agent 入口是 [`linnya decisions`](../core-cli/README.md#决策卡)，界面与工作台用 [HTTP 接口](../../../../features/conversation/decisions/README.md)。

## 谁来处理

负责人在每次读取时按派活关系现算，不存进卡片：

- 对话没有派活人：归用户。
- 有派活人，且主控对话仍在：归主控。
- 主控已转交：归用户，主控不能再答或再转。
- 主控对话已删除：归用户。

用户随时可以直接作答，不必等主控转交。转交引用原卡，不复制一张，所以答复只有一份。

## 作答

- 一张卡只接受第一次有效答复。两个窗口同时作答时，后到的一方得到已选定的卡片。
- 提卡时记下材料身份：图片按字节摘要，文档按节点身份和版本。作答时材料变了或不在了，先退回重看，带 `accept_changed_materials` 再答才接受。
- 答复和送达登记在同一事务里，任一失败都不留下另一半。送达时机固定为 `next_step`。主控答复时，送达记录带上主控当次运行的权限上限；用户本人答复不带。

## 编辑重发与删除

卡片随提出它的运行一起清除。被清除的运行做过的撤回和替换会撤销，原卡恢复待答；主控那一侧被清除的转交会放回。已经给出的答复不回滚，因为提卡的一方可能已经照它行动。

## 装配

`ConversationDecisionCollaborators` 需要派活关系读取和送达两个端口，由组合根的 `conversationDecisionCollaborators` 提供。没有提供时命令返回 `unavailable`，HTTP 返回 503，不写入任何卡片。送达状态变化后，送达一方要调用 `notifyConversationDecisionsChanged(db)`，界面才会把“等待送达”换成“已送达”。
