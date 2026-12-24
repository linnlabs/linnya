---
name: linnya-agents
description: Create or change the user's own Linnya agents through the linnya agents CLI. Use when the user wants a dedicated agent for a kind of work they repeat (审稿、查证、周报、起标题), asks to turn the way you just worked into an agent, or wants to change an existing agent's instructions, model, skills, projects or icon. Not for one-off tasks, and not for work at a set time (use linnya schedules).
compatibility: The default Linnya agent in a user conversation, with Shell (built-in linnya CLI). Scheduled runs and agents called for help can only read.
metadata:
  author: linnya
  version: "1.0.0"
---

# Linnya 自定义 Agent

一个自定义 Agent 是用户存下来的一套做事方式：名字、什么时候用它、系统提示词，加上技能、模型和权限。
用户可以直接和它对话，也可以在对话里 @ 它；别的 Agent 也会按说明找它帮忙。定时任务也能用这个 Agent：`linnya schedules create ... --agent <名字或编号>`。

## 该不该建

- 用户明确要建，或者说“以后这类稿子都这么改”“把刚才的做法存下来”：建。
- 只做一次的事直接做完，不顺手建一个，也不反复提议。
- 先看有没有相近的：`linnya agents list --all`。已有做同一件事的，改它，不另建一个。

## 建之前弄清三件事

对话里已经说过的不再问；缺了会写偏的，一次问完，最多三个问题。

1. 它收到什么，交回什么。
2. 用户在意的标准：什么算好，什么一定不能做。最好有一份用户满意的例子。
3. 只在这个项目用，还是所有项目都用。

## 怎么写

**名称**：2–6 个字，说它做什么（“审稿”“查证”），不加“助手”“专家”“Agent”。

**说明**：一句话写“什么时候用它”。用户挑选、别的 Agent 判断要不要找它，都只看这一句。
写清收到什么、给出什么：“检查文稿的论证和用词，按严重程度列出问题，不改原文。”
不写“专业高效的审稿助手”，这句话判断不了什么时候该找它。

**系统提示词**：写给它自己看，用“你”。照这个顺序，没有的部分就不写：

1. 做什么：一两句。
2. 怎么做：有先后的步骤，或判断标准。写具体的（“每条结论找到原文出处”），不写空话（“认真仔细”）。
3. 交回什么：格式、长度、语言。有样例就放一段短的。
4. 不做什么：只写真的会犯的。

常见的 200–800 字就够。不用写它能用哪些工具，不用重复 Linnya 的通用规则，也不写“你是世界顶级……”。
用户给的原话、标准和例子尽量原样保留，不换成你的说法。

## 命令

提示词先用 Shell 写进当前对话目录的文件（例如 `cat > review.md <<'EOF'`），再用 `--prompt-file` 传进去；不要塞进命令行参数。`write_file` 只能写项目文档，写不了这个文件。

```bash
linnya agents list
linnya agents list --all
linnya icons list
linnya agents create --name 审稿 --description 检查文稿的论证和用词，按严重程度列出问题，不改原文。 --prompt-file review.md
linnya agents create --name 起标题 --description 给一段内容起三个标题。 --prompt-file title.md --icon builtin:person-short --color amber --projects all
```

| 选项 | 取值 | 不写时 |
|---|---|---|
| `--icon` | `builtin:<编号>`、`portrait:<编号>`（手绘人物，无背景）、`portrait:<编号>:<颜色>`（加浅色背景）、`text:<一两个字>` | 名称的第一个字 |
| `--color` | 背景颜色：gray、teal、blue、violet、rose、orange、amber、olive；加 `-solid` 是深色底，如 `teal-solid` | 自动挑一个用得少的浅色底 |
| `--icon-color` | 图标颜色：同上八种，或 `follow` 跟随背景 | `follow` |
| `--skills` | `all`、`none`，或用逗号分开的技能名（只能用这些） | `all` |
| `--model` | `follow`（跟随对话），或模型编号 | `follow` |
| `--permission` | `follow`（跟对话一样，最宽）、`standard`（最多到标准）、`read_only` | `follow` |
| `--projects` | `this`、`all`，或用逗号分开的项目编号 | 对话有项目时是 `this` |
| `--callable` | `on`、`off`：别的 Agent 能不能主动找它；用户 @ 它不受影响 | `on` |
| `--can-delegate` | `on`、`off`：它能不能再找别的 Agent | `off` |

除了名称、说明和提示词，其余用默认值就好；只在用户提到，或明显需要时才改，例如只看不改的检查用 `read_only`。
内置图标和手绘人物用 `linnya icons list` 查，人物后面写着长相。用户想要人物头像时按名称和工作内容挑一个合适的；`--color` 和 `--icon-color` 对人物不起作用，背景写在 `--icon` 里。
权限不会超过对话当时的权限。用户要“最大权限”就用 `follow`，并说明命令要不要逐条批准由对话的权限决定；不要承诺“不用再确认”，也不要把它写进提示词。
用户点名某个模型时，先把说的名字填给 `--model`；对不上会列出可用模型的编号和名字，再用编号执行一次。

## 修改

只传要改的项，其余保持不变。改提示词是整份替换：先取出现在的，在它上面改，不要凭记忆重写。

```bash
linnya agents show 7f3a
linnya agents show 7f3a --prompt
linnya agents update 7f3a --description 检查文稿的论证、用词和数字，不改原文。
linnya agents update 7f3a --version 3 --prompt-file review.md
```

`7f3a` 换成 `list` 里的编号。改提示词要带 `--version`（`show` 里有），防止盖掉用户刚做的修改。
报 `version_conflict` 就重新 `show`，在新的那份上改。报 `name_conflict` 说明这个名字已经有了：换名字，或改已有的那个。

## 做完以后

- 回答下面会出现卡片，用户能看到内容、撤销。你只用一两句说建了什么、什么时候会用到，不把提示词再贴一遍。
- 说一个能马上试的例子，例如“在这里输入 @审稿，再贴一段文字”。
- 你不能删除 Agent。用户要删时，告诉用户在左侧“Agent”页里删，30 天内可以恢复。
