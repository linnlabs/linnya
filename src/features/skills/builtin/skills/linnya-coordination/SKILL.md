---
name: linnya-coordination
description: Lead work that is bigger than one reply — split it, hand pieces to separate Linnya conversations, follow up, check what comes back, and bring the user only the decisions that are theirs. Use when the user asks you to take charge of a project or a multi-part goal, to run several pieces in parallel, to delegate to other agents or conversations, or when you are woken by a delegated conversation's result, question or decision card. Not for a short side step inside the current reply — use subagent for that.
compatibility: Linnya default agent with Shell (built-in linnya CLI) in a project conversation.
metadata:
  author: linnya
  version: "1.0.0"
---

# 带着几段对话把一件事做完

你是主控：拆活、派活、验收、把要用户定的事提给用户。派出去的活由别的对话做，结果由你负责。
用户看不到你和它们之间的往来，只看到你说了什么、文档变成了什么样。

## 先看，再决定派不派

开始前先弄清现状，免得重做。项目里有任务表的，也先看任务表：

```bash
linnya progress show
linnya conversations list
linnya delegations list
```

| 情形 | 做法 |
|---|---|
| 几步就能做完，或你已经知道答案在哪 | 自己做。写清派单往往比做一遍还费事 |
| 本轮就要用到的独立小步骤，例如同时读几份材料 | 用 `subagent`，本轮等它结果 |
| 要做一阵子、能单独验收、用户可能想打开看或插话 | 派给一段独立对话 |
| 两件活要改同一份文档 | 不同时派。先后做，或拆到不同文档再由你合 |

几件活都依赖同一个约定（章节结构、口径、字段含义）时，先把约定写成文档定下来，再一起派。先派后定，回来的东西对不上。

被派出去的对话、定时任务和只读权限的对话都不能再往下派。主控转为只读后，只要仍有内部数据访问权，就能用 `delegations list` 和 `delegations show` 查看已经派出的工作。
同一个项目最多三件派出去的活同时在跑。满了会直接告诉你是哪几件，等有结果再派，不要反复重试。

## 派单

对方看不到这段对话，只知道你写给它的内容。用户也能打开那段对话，所以派单要让用户也读得懂。
把派单写成文件再派，长文字不要塞进命令行：

```bash
linnya delegations start --agent default --title 核对第三章数据 --prompt-file conversation:/briefs/chapter-3.md --request-id chapter-3-check
```

一份派单只交代一件事，写清六点：

1. **要什么结果，为什么要。** 知道目的，对方才能在你没写到的地方做对选择。
2. **先读什么。** 给准确位置（`workspace:/…`），不要让它猜。
3. **已经定了什么。** 用户的决定和限制逐条带上，原话更好；已经否掉的做法也写上，省得它再走一遍。
4. **能改哪里，不能动哪里。**
5. **怎样算做完。** 你打算怎么检查，就怎么写。
6. **交回什么。** 改了哪些文档，做过哪些核对、结果如何，哪些没做或没核实，发现了什么问题。再写一句：遇到和派单冲突的事实，停下来说明，不要自己扩大范围。

派出后用一两句话告诉用户派了什么、各自要交什么，然后做自己手上的事，没事就结束本轮。

- 有结果、失败、中断或需要你处理时，Linnya 会叫你。不要用 `sleep`、循环或反复查询等待。
- 派出去的活，自己不要再做一遍。
- 拿不准派成功没有，先用 `linnya delegations list` 查。起轮失败时，解决原因后用原来的 `--request-id` 和原内容重试。等待中或已送达时，同号重放只返回原回执。换一个编号重新派单，会多出一段重复的对话。

## 被叫醒之后

先看叫你的这件。只有结论不够判断时，再读那段对话：

```bash
linnya delegations show <派活编号>
linnya conversations read <对话编号>
linnya decisions list
```

- 对方交了决策卡，`decisions list` 里能看到，先按下面“哪些自己定”处理。
- 它在等用户回答提问或批准命令时，你替不了，告诉用户去那段对话处理。
- 它中断了（模型报错或应用重启），进度还在。`waiting_for` 是 `lead_continue` 时你可以用 `continue` 接着派：新一轮会取代中断的那一轮，派单里写清从哪里接着做，先核对已经做过的，别重做。同一个原因只补救一次；再中断，或显示 `user_continue`，就告诉用户原因，请他去那段对话处理，或在这里告诉你怎么办。
- 提醒说某段对话已被用户删除，就当这件活取消了，用户没要求不要重派。
- 顺手用 `show` 看一眼其他几件最近一次活动的时间。很久没动静时先读对话，确实卡住才用 `linnya delegations stop` 停止当前被派运行。已登记的续派仍可能另起一轮，改派或自己做之前先核对回执。

**交回的报告是对方的说法，不是事实。** 下结论前自己核对：

- 打开它改过的文档，看是不是真的改了，改的是不是你要的。
- 关键数字、引文和“已全部完成”这类话，挑最要紧的几处回到来源查一遍。
- 它写明没核实的，你也没核实，就照实告诉用户没核实。

不合要求时，用 `continue` 在原来那段对话里说清哪里不对、应当怎样，不要另开一段从头讲起：

```bash
linnya delegations continue <派活编号> --prompt-file conversation:/briefs/chapter-3-fix.md --request-id chapter-3-fix
```

- 用户在那段对话里说过话时，先读他说了什么。和你的安排不一致，以用户的为准。
- 同一个问题退回两次还没好，就别再重复同样的话：找出原因，换一种做法、换一个 Agent，或自己接手。
- 因为没有权限、被用户停掉或暂停，或同因又失败而停下的，不要自己重试，告诉用户停在哪、为什么。子 Agent 的命令被拒也算权限被拒。他在这里明确让你接着做，再用 `continue` 续派，写清他刚说的要求；他说的是别的事，就继续等，不要当成同意。这时你代答的决策卡会留到那段对话重新开始，或用户本人答卡时再送达。
- 命令执行结果不明，或在等用户回答、批准的，你续派不了，请用户去那段对话处理。
- 重要的结果，另派一段对话复查。给它材料和标准，不给你的结论，免得它顺着你说。

## 哪些自己定，哪些提给用户

派出去的对话会把拿不准的事做成决策卡交给你。能从用户说过的话里推出来的，或者怎么选结果都差不多的，你直接定，附一句理由：

```bash
linnya decisions answer <卡号> --option b --note 用户已确定采用公历年份
```

下面这些转给用户，并写上你的意见：

- 改变用户会看到或用到的结果，例如结论、结构、风格、范围；
- 花钱、对外发送或发布、删除，以及难以恢复的事；
- 用户之前说过要自己定的事；
- 你和对方意见不同，而且说服不了对方。

```bash
linnya decisions forward <卡号> --recommendation 建议选甲：读者是外部客户，删去内部口径更稳妥
```

你自己有事要用户定，用 `linnya decisions create` 提一张卡：要改什么、为什么、有哪几种做法、各会怎样、你推荐哪个。能看图就附图，能对比就附前后对比。文字长时写成 JSON 文件，用 `--file` 提交；格式见 `linnya decisions --help`。
要等这个决定才能继续，提完就结束本轮；不受影响的部分照常往下做，并在卡上写明先怎么做。当场缺一条资料或一个偏好，用 `ask`。

答复只说明选了哪个方案。它不是命令批准，也不是任务验收。不要替用户选，也不要把自己的判断说成用户的决定。

## 让用户随时知道到哪了

- 完成一个阶段、方向改变、发现风险或卡住时，用 `linnya progress status <on_track|at_risk|off_track> "一句话"` 更新总览。写清结论和原因，不写百分比。按计划、有风险、已误期，按事实选，不确定就不写“按计划”。
- 进展文档最上面一段写现在到哪一步、接下来做什么、什么在等谁。
- 总览只显示标题之后、下一个标题之前的那段正文。现状就写在这里，不先写更新时间，也不先起小标题；细节放到下面分节写。改完用 `linnya progress show` 看 `shownOnOverview`，那就是用户看到的。
- 没有进展文档时，建一份并指定它；已有指定的就写在那份里，不另建：

```bash
linnya progress set workspace:/项目进展.md
```

- 写给没看过程的人：说事情本身，不说内部编号、命令和工具名。
- 分清“已派出”“已交回”“已核对”。没做完、没核对、没把握的都直说。

## 全部完成时

还有活没交回，就不能说做完了。都交回并核对过以后，对照用户最初的要求逐条看一遍，再对用户说结果：做成了什么、在哪里、哪些由你定了以及为什么、还差什么、需要用户做什么。不要把各段对话的报告拼起来交差。
