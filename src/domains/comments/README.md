# 评论

用户和 Agent 在文档某一处的讨论。所有文档类型共用这里的规则、存储和操作，文档类型只需要认得自己的内容。
数据合同在 [`document-comments.ts`](../../../packages/schemas/src/document-comments.ts)，文字定位在
[`document-comment-quote.ts`](../../../packages/schemas/src/document-comment-quote.ts)，界面见 [Renderer 评论](../../../apps/renderer/domains/comments/README.md)。

## 负责与不负责

- 负责：讨论与回复的读写、谁能做什么、删除与撤回、评论现在指不指得到原文、共用评论表、改动通知。
- 不负责：内容怎么改、改动怎么审阅。Agent 按评论改了内容，仍走各文档类型自己的规则（Markdown 等用户接受，Slides 与表格直接生效，画布带角标）。
- 不负责：把评论交给 Agent 处理。发起对话、写回回复在 [comment-agent-runs](../../app-hosts/linnya/application/comment-agent-runs/README.md)，这里不认识 Agent 的运行。
- 不解析 `part`。它是文档类型自己定的编号，出现在这里的代码只比较是否相等。任何插件的业务词都不进这个目录。

容易混淆、但不归这里的：表格的审核记录与改动记录、画布的改动角标、对话里引用的内容、Markdown 的待审修订。

## 一条讨论

一处内容、第一条评论和若干回复，只有“未解决”和“已解决”。同一处可以有任意多条讨论，存储和规则都不限制。

评论说的是哪里分两层：

- `part`：哪一部分，必有。
- `quote`：这一部分里的哪几个字，可以没有。只记选区两头各一小段原文和前后几个字，不在正文里插标记：插了标记，Agent 读到的正文会夹满记号，按原文替换时也对不上。

写评论时另存当时的名称和摘录。内容删掉以后，列表里仍说得清当时评论的是什么。

现在指不指得到，读取时现算，不保存：

| 状态 | 判断 | 界面 |
| --- | --- | --- |
| `current` | 这一部分还在；有 `quote` 时原文找得到，没有时现在的文字与当时的摘录一致 | 标记画在原处 |
| `changed` | 这一部分还在，但原文找不到，或只剩开头，或文字与当时不同 | 退回到整个部分，写明“原文已改动”并保留当时的原文 |
| `deleted` | 这一部分没有了 | 只留在列表里，写明“内容已删除” |

指错比找不到更糟。同样的话出现多次时按前后文认，认不准就算找不到。

## 谁能做什么

| | 用户 | Linnya 的 Agent | 外部调用方 |
| --- | --- | --- | --- |
| 新增、回复 | 可以 | 可以 | 可以 |
| 修改 | 自己写的 | 自己写的 | 自己写的 |
| 删除一条回复 | 都可以 | 自己写的 | 自己写的 |
| 删除整条讨论 | 都可以 | 自己开头，且没有别人的回复 | 自己开头，且没有别人的回复 |
| 标为已解决、重新打开 | 可以 | 不可以 | 不可以 |
| 撤回删除 | 可以 | 不可以 | 不可以 |

- 是否解决由用户判断。Agent 处理完只回复，用户看过再收起；让 Agent 自己标，容易漏看它改了什么。
- 执行者由入口确定，请求里不能自报：界面请求是用户，命令行按运行身份得出。子任务写的评论记在发起它的 Agent 名下。
- “自己写的”按种类加 `agentId` 判断，默认 Agent 的 `agentId` 为 null 时再比名字。外部调用方比自报的名字，没报名字的认不出是谁，不能改也不能删。名字核实不了，这条只防误删，不当安全边界；用户写的评论不受影响，因为“用户”不能由命令行自称。
- 规则只写在一处纯函数里，两种存储和所有入口都经过它，包括 Agent 用 `write_file`、`edit_file` 改 Markdown 正文里的批注注释，见 [Markdown 的文件写入](../markdown/README.md#pending-与-editor-提交)。

## 两边同时改

编辑器里的改动还没存进去，Agent、命令行或另一个入口又改了评论，按编号合并：先看是哪一条讨论，再看是其中哪一条回复。改的不是同一处就都留下，例如一边标为已解决、一边回复。

| 两边做了什么 | 结果 |
| --- | --- |
| 各回复同一条、各写一条新的 | 都留下，回复按写的先后排 |
| 一边删掉讨论，另一边写了新回复或改了文字 | 整条留下。删的人没看到那句话，再删一次即可；悄悄丢掉就找不回来了 |
| 一边删掉讨论，另一边只标了已解决 | 删掉 |
| 一边删掉一条回复，另一边改了这条回复 | 改过的留下 |
| 同一句话两边改成不同的样子 | 保留编辑器里的，另一版作为一条回复留在这条讨论里，作者和时间不变 |
| 一边删掉整段，另一边改了上面的评论 | 段落照删，评论带着改动进“内容已删除” |

正文和评论互不牵连：评论怎么改都不会让正文报冲突；正文自己合不起来时，评论照样显示、照样存。规则只有[一份](../../../apps/renderer/domains/editor/features/Annotation/README.md#两边都改了)，在编辑器一侧：后端按版本号拒绝过期的写入，不做合并。

## 存在哪里

| | Markdown 文档 | 其他文档类型 |
| --- | --- | --- |
| 位置 | 正文里，见 [Annotation 与正文](../../../apps/renderer/domains/editor/features/Annotation/README.md) | 这里的评论表 |
| 原因 | 文档会导出成文件、由 Agent 按文件读写，评论要跟着走 | 内容里没有放注释的地方；写进源码会被 Agent 改掉，每条评论还会多出一个版本 |

两种存储对调用方是同一套操作，返回同样的数据。Markdown 不经过评论表，只有一种例外：段落没有了，它上面的评论没有地方可放，转存到评论表，显示为“内容已删除”；段落恢复后回到正文。规则如下：

- 只看段落。段落整个没了才转存；段落还在、批注没了，就是有人删了评论，不转存。批注跟着文字搬到别的段落，也不算没了。
- 怎么没的都一样：用户删掉、接受 Agent 的删除、拒绝或撤掉还没接受的新增、整篇重写、恢复历史。正文版本只有一处写入，在那里比较前后两版，调用方不用各自处理。
- 段落回来时，同一个编号以正文为准，文字和已有的回复都用正文里的，只补上表里新写的回复和“已解决”；正文里没有这个编号时，整条挂回原来那一段。列表里改过的文字、删掉的评论，不会改掉跟着正文回来的那份；撤销带回段落时由打开着文档的编辑器先换成处理以后的样子，见 [Annotation](../../../apps/renderer/domains/editor/features/Annotation/README.md#段落没了的评论)。
- 一条评论同一时间只在一处。转存与取回和正文版本在同一个事务里。
- 抽成新笔记是搬走，评论跟着去新笔记，原文里不留。


评论表随文档走：文档彻底删除时一起清理，进回收站时保留，移到别的项目时跟着走。插件停用或卸载后评论仍在库里，重新装上即可看到。

| 操作 | 评论怎么办 |
| --- | --- |
| 恢复历史版本 | 不动评论，按原文重新定位。评论不是内容的一部分，不能因为看旧稿而丢掉后来写的 |
| 复制文档、复制其中一部分 | 不带评论。Markdown 在 Linnya 内部粘贴段落时例外，原样带上：本文档里剪切再粘贴是搬动，编号不变；复制出来的和从别的文档粘贴来的是副本，换新编号 |
| 移动 | 跟着走 |
| 导出 | Markdown 带；Word、PDF、PPTX 不带 |

写评论不产生内容版本，不改文档的修改时间，也不记入[行动账本](../action-ledger/README.md)。Markdown 的评论与正文同存，沿用它自己的版本规则。

## 删除与撤回

Markdown 正文里的评论直接去掉，撤回由打开着文档的编辑器完成，后端撤不回来（返回 `comment_not_found`）。评论表（包括转存过来的）按下面的规则：

删除先做标记，界面给一次“撤回”。同一份文档下一次删除评论时，顺带清掉七天前删除的。没有回收站，也不为撤回另存一份数据。
删除第一条评论等于删除整条讨论；撤回时回复一起回来，此前已经单独删除的回复不回来。

## 通知

评论表有改动时，提交后发一条 Workspace 事件，带文档与项目编号，不带内容；打开着这份文档的界面重新读取。
Markdown 的评论在正文里，沿用正文更新事件，转存和取回也随它一起，不另发；只改了转存的评论时没有新的正文版本，才发评论事件。显示评论列表的界面两种事件都要听。

## 文档类型怎么接入

在 `DocumentTypeBackendHook` 上声明 [`comments`](../../../packages/plugin-host-contract/backend/documentComments.ts)，回答“这些编号现在叫什么、是什么文字、排在哪”。
不返回的编号就是已经没有了。没有声明的类型不能写评论，界面不出现入口，命令行说明原因。

## 目录与验证

- `definitions/commentStore.ts`：存放处接口。共用评论表与 Markdown 正文各实现一份，操作编排分不出差别。
- `functions/commentPermissions.ts`：谁能做什么，只在这一处。
- `functions/arrangeCommentThreads.ts`：对照现在的内容算状态。排先后的规则在 `document-comments.ts`，与编辑器共用。
- `functions/resolveCommentQuoteText.ts`：在部分文字里按原文找唯一一处并记成定位；找不到或出现多次交给调用方说明。
- `orchestration/createDocumentCommentOperations.ts`：`list`、`apply`，和只读的 `locate`（把部分编号与原文文字换成新增评论要的位置，命令行用）。权限、编号和“有没有实际变化”在这里判断；失败只给合同里的失败码，说明文字由各入口自己写。
- 命令行入口见 [Core CLI 评论](../../app-hosts/linnya/application/core-cli/README.md#评论)。
- `infrastructure/sqlite/`：评论表（`documentCommentTable.ts`，不开事务、不发通知）与建在它上面的存放处。讨论和回复放一张表，因为操作只给一个编号，它可以是其中任意一条。
- Markdown 的存放处在 [`markdown/features/document-comments`](../markdown/README.md#正文里的评论)。
- Host 装配：[按文档类型接上存放处](../../app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations.ts)、[界面请求](../../app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentCommentRequests.ts)。

```bash
pnpm exec vitest run src/app-hosts/linnya/adapters/document-comments packages/schemas/src/document-comment-quote.test.ts
```
