# Turn Work Fold

主时间线的终态折叠：一轮正常结束且有最终回答后，把本轮的思考、叙述与工具调用收成一行“已工作 x 分 x 秒”，
写法与“已思考”一致，只写时长、不写步骤摘要。点击原地展开，展开状态只在本次打开应用期间有效。

## 规则

`functions/projectTurnWorkFolds.ts` 是唯一规则 owner：

- 一轮从一条开启轮次的消息到下一条（`functions/isTurnRootMessage.ts`）：用户消息，或叫醒了一次运行的系统提醒（`opens_turn`，
  例如派出去的对话交回结果、决策卡有了答复）。运行中途的插话（`delivery: 'mid_run'`）和顺带送达的提醒不算。
- 折叠条件：开启这一轮的消息的 `agent_work.outcome` 为 `completed`、本轮没有仍在进行（含等回答、已暂停）的运行、
  有最终回答、且有过程可收。失败、停止或没有结算时长的历史轮次保持原样。
- 收起：思考、叙述、部分回答、重试/错误通知、上下文摘要，以及不是交付成果的工具调用。
- 留在外面：用户消息、系统提醒、插话、最终回答、客户端提示、命令权限变化，以及工具 owner 声明为 `image` 的工具
  （生成的图片是交付成果）。
- 开启这一轮的消息不在已加载的行里（长运行只加载尾部，外部 Agent 发起的运行常有几百步）时，按随窗口带回的
  `leading_turn` 判断：它记着第一行之前最近一轮的消息身份与结算，开头那些行就属于这一轮。
  折叠行的 key 仍由那条消息的 ID 决定，往前翻到它进入窗口后是同一个折叠，展开状态不丢。
- 时长取 `agent_work.duration_ms`。它是最后一次执行的时长；暂停后继续的轮次只算继续后的那一段。
- 这一轮有用户 Agent 帮忙时，折叠行（以及运行中的底部状态行）在文字右侧显示头像（折叠行 16px）与名字：只算真正派出去的子任务——运行中用 `args.agent_name`，成功用结果里的 `agent`；用户只是 @ 了、没派出去或没派成的都不显示。同一 Agent 只显示一次，按出现顺序，最多 3 个，再多显示“等 N 个”；纯函数在 `functions/projectTurnWorkFoldAgents.ts`，不新增存储。展开收起与运行中都一样显示，整行仍是一个按钮。
- 历史窗口按收起读取时过程行不在窗口里，后端随窗口带回每轮帮忙的 Agent（`turn_agents`）；界面优先用后端的，没有（刚跑完、还没重新加载）才从本轮行里推。

## 与历史窗口的关系

历史窗口按“收起的轮次”读取：收起的一轮，过程行不进窗口，窗口容量（320 行）只算看得见的行。
一轮有几百上千步，窗口里也只占它的用户消息、“已工作”和最终回答（外加插话与交付成果），更早的轮次照常可见。

- **谁来判定**：后端按与本投影相同的口径划分轮次并判定哪些可以收起（结算为 completed、有最终回答、有过程），
  随窗口返回 `foldable_turn_ids`，并只为这些轮次带回真正派出去的用户 Agent（`turn_agents`，没有时不带字段）。界面的折叠投影以它为准：过程行或最终回答不在行里时，照样显示“已工作”那一行。
- **界面声明什么**：每次读窗口时带上用户点开的轮次（完整读取）和结果算交付成果的工具名（留在外面）。
  展开状态只在界面里，工具的呈现由工具注册表决定，所以这两项由界面给出；接线在
  `registrations/ensureConversationWindowCollapseScopeRegistered.ts`。
- **点开与收起**：`orchestration/toggleTurnWorkFold.ts` 先记下选择，再让窗口从当前第一行起按新的范围重读
  （`reloadWindowScope`）。点开一轮很长的运行时窗口装满为止，往下滚照常翻页；收起后过程行让出窗口。
- **正在进行、暂停、失败或停止的轮次**不收起，后端原样返回全部行。
- 本轮刚结束时过程行还在窗口里，由投影在界面上隐去；下一次读取窗口后它们不再占窗口。
- 不声明收起的读取方（CLI `messages` 等）照旧拿到全部行。

内容不足一屏时界面自己往前补页的规则见
[conversation-virtualization](../../docs/conversation-virtualization.md) §2 第 5 条。

## 接线

- `composables/useTurnWorkFoldRows.ts` 套在增量 visual-row builder 之后，只被 `ConversationView` 使用；Subrun 详情不折叠。
- 投影会按最终顺序重算视觉轮次首尾标记，没变的行沿用原对象，流式输出时不让整屏行组件重渲染。
- `store/turnWorkFoldStore.ts` 只存用户点开过的轮次，不持久化。
- 点开或收起时 `ConversationView` 先把滚动意图定在当前位置（`holdReadingPosition`）：一问一答不足一屏时意图还是“跟随底部”，
  不改的话点开几百步过程会直接跳到末尾。
- 折叠或展开删去视口内的行时，阅读位置由 `ui/conversationView/functions/removalViewportAnchor.ts` 锚定，
  见 [conversation-virtualization](../../docs/conversation-virtualization.md)。

## 验证

`__tests__/projectTurnWorkFolds.test.ts` 覆盖收起与展开、过程行或最终回答不在窗口里的轮次、仍在进行/失败/停止/没有结算的轮次不折叠、
插话与图片留在外面并重算轮次边界、系统提醒叫醒的每一轮各自收起、后端 Agent 优先于行内推导、对象复用。`__tests__/projectTurnWorkFoldAgents.test.ts` 覆盖成功/运行中的子任务与“@ 了但没派出去不显示”。`__tests__/toggleTurnWorkFold.integration.test.ts` 覆盖点开、收起时窗口按新范围重读。真机效果用 Desktop 探针验收。
