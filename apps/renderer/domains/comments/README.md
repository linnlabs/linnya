# 评论界面

所有文档类型共用的评论卡片、同一处多条时的单行列表、输入框、弹层和右侧评论列表。
规则、权限与存储见 [Core 评论](../../../../src/domains/comments/README.md)，数据合同在 `@app/schemas` 的 `document-comments`。

## 分工

- 这里拥有：一条讨论怎么显示和操作、列表、弹层，以及[每份文档的评论数据和动作](./definitions/documentCommentsController.ts)这一个接口。
- 文档类型拥有：标记画在哪、点标记时弹层挂在哪、怎么滚到某一处。它们不自己画卡片，也不接触存储。
- 接口有两种实现，界面不区分：Markdown 由编辑器提供，评论在正文里，还没保存的改动也算数，段落没了的那几条读写评论表；其他类型都读写共用评论表。
- 评论卡片是业务组件，不进 `@linnya/renderer-ui`。插件要用时由 Host 提供现成的弹层，不把卡片拆给插件拼。

## 显示规则

- **收起的一条**：作者、时间、正文最多两行；有回复时下面一行写条数、最后是谁和时间。
- **打开的一条**：正文和回复全部显示，底部是回复框。同一时刻整份文档只打开一条。
- **同一处有多条**：放在一张卡片里，每条一行，只显示正文开头、Agent 图标和回复数；点哪一行，哪一行原地展开。超过四条先收起后面的，写“还有 N 条”。要打开的那条在收起的部分里时，先全部展开。
- **已解决的**从内容旁边收起，只在列表里看得到，可以重新打开。
- **原文已改动**：保留当时的原文并划掉，旁边写“原文已改动”。**内容已删除**：同样保留当时的原文，写“内容已删除”，点它不跳转。
- 作者：用户显示为“我”；Agent 带 Linnya 图标，名字按编号从注册表取，已经没有的角色用评论里留的名字；外部调用方显示它自报的名字，没报时写“Linnya CLI”。
- 删除立即生效，给一次“撤回”，不弹确认。
- 颜色用专门的评论色，不借用警告色；它只出现在内容上的标记和原文引用的下划线上，卡片本身保持中性。
- **处理状态**占打开的卡片里最后一条下面的一行；收起的卡片用它换掉“几条回复”那一行，单行里只有右侧一个记号，提示写明是哪一种。写回以后这一行消失。
- 用户只能用鼠标做到的，用键盘也要做得到：逐行移动、展开、回复、关闭，焦点回到打开它的地方。

## 交给 Agent

发起对话、写回回复和运行记录在[后端](../../../../src/app-hosts/linnya/application/comment-agent-runs/README.md)，这里负责让用户选 Agent、按顺序发出去、把进度显示出来。

- **交给谁只看正文。** 写新评论或回复时，发送那一刻正文里有“@名字”就交给它，手打的和从名单里选的一样；一条只交给一个，取最前面的。从名单里选了谁另外记着，只在两个 Agent 重名时用。修改旧评论不会启动 Agent；这条讨论正在处理时，再写一句只是普通回复。
- **先存好再开始。** 后端按编号去读评论，所以先等 `DocumentCommentsController.whenSaved()`，存不上就不发请求。没能开始时评论照样留着，原因和“重试”写在那条评论上，不另弹提示。规则都在 [`handOverMentionedComment`](./orchestration/handOverMentionedComment.ts)，新评论由内容一侧写进去以后调用它，回复由 `useCommentThreadActions` 调用。
- **处理状态每份打开的文档一份**（[`createDocumentCommentAgentRuns`](./orchestration/createDocumentCommentAgentRuns.ts)），随评论接口登记和关闭，用 `readDocumentCommentAgentRuns(controller)` 取。它按讨论编号跟踪，只有状态变了的那条会重画；关闭以后晚到的结果不写。与评论接口分开，因为它对所有文档类型都一样，接入方不用实现。
- **一次交几条**：列表底部的按钮只数未解决、最后一句是用户说的、不在处理中的，最多取后端一次能收的条数。只有一条时和在评论里 @ 一样，不带说明；几条一起没能开始时只提示一次。
- **名单和模型由 Host 提供**（`COMMENT_AGENT_DIRECTORY_KEY`），评论域不认识对话和模型设置。名字必须与作者名同源，正文里的“@名字”靠它认人。

## 接入一种文档类型

- **登记**：文档打开并能读到评论时用 [`registerDocumentComments`](./registry/openDocumentComments.ts) 登记它的评论接口，关闭时注销。没有登记的文档，顶栏和右侧都不出现评论入口。同一份文档只登记一份，列表、卡片和内容上的标记都经 `useDocumentComments(documentId)` 取它，`activeThreadId` 因此总是一致。
- **怎么摆**：[`commentsViewStore`](./store/commentsViewStore.ts) 记右侧列表是否打开，以及内容旁边怎么显示（卡片、只留图标、全部隐藏）。列表打开时内容旁不再排卡片，点标记或图标是选中列表里的那一条。
- **操作**：组件发出的事件统一交给 [`useCommentThreadActions`](./orchestration/useCommentThreadActions.ts)（`v-on="threadEvents"`），失败提示、删除后的“撤回”、解决后不再算正在看、打开对话都在那里，接入方不另写。
- **作者名**：Host 在文档窗格上提供 `COMMENT_AUTHOR_NAME_KEY`，接入方取出来传给组件的 `nameAuthor`。
- **Agent**：Host 同样在文档窗格上提供 `COMMENT_AGENT_DIRECTORY_KEY`，接入方传给组件的 `agents` 和 `useCommentThreadActions`，处理状态传给 `agentRuns`。不传时评论照常使用，只是没有 @ 和处理状态。

## 组件与公开入口

对外公开入口为 [`index.ts`](./index.ts)，导出四个组件、上两节的登记与操作、文案，以及入参与事件类型；样式聚合于 [`styles/index.css`](./styles/index.css)。组件只收数据、发事件，不直接调用接口；界面操作者始终为用户本人（自己写的能改、都能删、都能标为已解决和重新打开、已解决不能回复），完整权限校验由后端统一执行。

- **`CommentThread`**（一条讨论）：支持独立卡片（`surface="card"`）与嵌入列表/分组（`surface="inline"`）。展开态正文按需动态加载 `@linnya/markdown-document-core` 只读投影渲染，链接点击经 `openExternalUrl` 安全打开；收起态的摘要用 `@linnya/markdown-document-core/plain-text` 同步取看得见的文字，不加载编辑器和公式排版。没写完的回复（按讨论编号）和改到一半的正文（按评论编号）暂存在内存 Pinia store 中，切换讨论、换页、换显示方式或重挂后不丢失；回复在发送成功或清空时删除，修改在保存成功或取消时删除。`highlighted` 表示对应的内容标记正被鼠标停着。由卡片自身点开时将焦点移到展开容器（`tabindex="-1"`，不画焦点框），Esc 收起并把焦点还回触发器；由外部 prop 设 `open` 时不抢焦点。
  - 入参：`thread`、`open`、`surface`、`nameAuthor`、`agents`、`agentRun`、`compose`、`showTarget`（总是写明说的是哪里，列表用；默认只在原文对不上时写）。
  - 事件：`open(threadId)`、`close(threadId)`、`reply({ threadId, body, done })`、`edit({ threadId, commentId, body, done })`、`delete({ threadId, commentId })`、`set-resolved({ threadId, resolved })`、`open-conversation({ conversationId, commentId, threadId })`、`retry-agent({ threadId, agentId })`、`stop-agent(threadId)`。
  - 公开方法：`focusThread()`、`focusTrigger()`、`focusReply()`。
- **`CommentThreadGroup`**（同一处多条）：单行列表卡片，行高 28px，超过 4 条收起后部；选中项在收起部分里时自动全部展开；同一时刻只展开一条。从单行展开时将焦点移到展开容器，按 Esc 收起并把焦点还给原单行；外部设 `activeThreadId` 不抢焦点。
  - 入参：`threads`、`activeThreadId`、`nameAuthor`、`agents`、`agentRuns`、`compose`。
  - 事件：`update:activeThreadId`、`hover-thread`，并透传 `CommentThread` 的全部业务操作事件。
- **`CommentComposer`**（共用输入框）：新建评论、回复与原位修改共用，复用 `CustomTextarea` 自动增高至约 8 行后内部滚动。Enter 提交、Shift+Enter 换行、输入法组字期间 Enter 不误发、Esc 取消；修改模式下无改动提交按取消处理；发送中禁止重复提交，焦点一直留在输入框，失败保留文字并显示原因。输入 @ 弹出 Agent 名单：↑↓ 移动，Enter 或 Tab 选中，Esc 只收起名单；正文里已经交给了一个时不再弹。名单挂在 `body` 上，靠输入框的 `aria-controls` 认主，判断“点在外面”的地方要用 `containsWithControlledPopups`。
  - 入参：`modelValue`、`mode`（`'new' | 'reply' | 'edit'`）、`placeholder`、`ariaLabel`、`initialValue`、`submitting`、`disabled`、`error`、`autofocus`、`maxLength`、`agents`（不传就没有 @）。
  - 事件：`update:modelValue`、`submit(body)`、`cancel()`、`pick-agent(agentId)`。
- **`CommentList`**（右侧评论列表）：一张悬浮卡片，外形由本域画，宽高和离窗格边的距离由接入方给。表头只有一行：左边是“未解决 / 已解决”双页签（含条数），右边是显示方式和关闭，不另写“评论”标题（名称留给读屏）。条目之间靠留白分开、不画线，悬停和展开时才有浅底；内容滚到两端时渐隐。当文档里有多位作者时，页签右侧显示紧凑的按作者筛选下拉（默认“全部作者”，仅有一位作者时不出现）。一条讨论算在写第一条的那位名下：同一编号 Agent 归为一位，用户归为“我”，外部调用方按名字，选项按列表首次出现顺序并带总条数；两个页签共用同一筛选，同时作用于页签条数、内容、空状态以及底部的“交给 Agent 处理”与“标为已解决”两个批量操作；筛选不保存到本机，换文档、所选作者无剩余评论（或只剩一位作者）以及从内容中点选筛选之外的讨论时自动回到“全部作者”。每条先展示定位目标（原文、摘录或名称）再接 `CommentThread`，内容已删除的稳定排在最后且点击不发出 `reveal`；未解决页底部在存在“Agent 已回复”讨论时显示批量解决按钮，它上方是“交给 Agent 处理 N 条”；直接渲染即可在 500 条规模下满帧滚动，无需虚拟列表。从列表项点开时焦点移到展开容器、Esc 回到原条目；按 Esc 先收起列表内打开的下拉菜单，其次收起眼前展开的那条，没有展开的再发出 `close`，由宿主收起列表并把焦点交回顶栏按钮；一条因解决、重新打开或删除从眼前移走时，焦点接回列表本身；`activeThreadId` 变化时（必要时先重置作者筛选）切到对应页签并调用 `scrollIntoView({ block: 'nearest' })`（已在视口内不动，展开后超出底边时顺势滚入），外部选中不抢焦点。
  - 入参：`threads`、`activeThreadId`、`tab`、`nameAuthor`、`agents`、`agentRuns`、`showClose`、`batchResolving`。
  - 插槽：`header-actions`（供接入方在关闭钮左侧放显示方式开关）。
  - 事件：`update:activeThreadId`、`update:tab`、`reveal(threadId)`、`close()`、`resolve-agent-replied(threadIds)`、`hand-over({ threadIds, agentId })`，并透传 `CommentThread` 的全部业务操作事件。
  - 公开方法：`focusPanel()`。

## 目录分工

- `definitions/`：`DocumentCommentsController` 与组件窄类型合同（[`commentUi.ts`](./definitions/commentUi.ts)）；Agent 名单与处理状态（[`commentAgents.ts`](./definitions/commentAgents.ts)）。
- `registry/`：打开着的文档各自的评论接口和处理状态。
- `store/`：仅存于内存的回复与修改草稿暂存（[`commentDraftStore.ts`](./store/commentDraftStore.ts)），以及列表开关与显示方式（只记住显示方式）。
- `orchestration/`：组件事件到评论接口的落地；交给 Agent 的先后和处理状态的读取。
- `infrastructure/`：读写后端评论的请求（[`documentCommentsIpc.ts`](./infrastructure/documentCommentsIpc.ts)），送不到或对不上合同时返回失败码，不抛错；处理状态的读取、开始、停止和变化通知（[`commentAgentRunsGateway.ts`](./infrastructure/commentAgentRunsGateway.ts)）。
- `functions/`：纯业务规则——界面权限投影（[`commentPermissions.ts`](./functions/commentPermissions.ts)）、展示排序/摘要/收起（[`commentPresentation.ts`](./functions/commentPresentation.ts)）、按作者归组与筛选（[`commentAuthorFilter.ts`](./functions/commentAuthorFilter.ts)）、认出正文里的“@名字”（[`commentAgentMention.ts`](./functions/commentAgentMention.ts)）、处理状态的文字与批量条数（[`commentAgentRuns.ts`](./functions/commentAgentRuns.ts)）与按需 Markdown 只读投影（[`commentMarkdown.ts`](./functions/commentMarkdown.ts)）。
- `locales/`：中英文文案表（[`commentMessages.ts`](./locales/commentMessages.ts)），时间统一经 `@app/localization` 的 `useHistoryTime()` 格式化。
- `styles/`：评论域样式，全部消费 `@linnya/renderer-ui` 语义与功能 token（评论标记使用 `--color-comment*`）。
- `ui/`：上述四个业务组件及内部辅助子组件（`CommentActionMenu`、`CommentMarkdownBody`、`CommentAgentMenu`、`CommentAgentStatus`、`CommentAgentMark`）。
