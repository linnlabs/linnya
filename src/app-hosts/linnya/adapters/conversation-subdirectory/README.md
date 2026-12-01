# 对话工作目录的子文件夹

App Server 代替 Agent 往对话工作目录的子文件夹写文件（`linnya image` 的结果写进 `assets/`，`plugin_cli`
的输入文件写进 `inputs/`）之前，用 `ensureConversationSubdirectory(root, name)` 取得这个子文件夹。

- `root` 必须是已经过[会话目录准入](../../application/conversation-lifecycle/README.md)的路径；这里不做准入。
- 子文件夹不存在就建，并发首次创建遇到 `EEXIST` 不算错；建好后 `lstat`，是符号链接或不是文件夹就抛
  `UnsafeConversationSubdirectoryError`。会话目录里的 Shell 能放链接，预先放好的链接不能把写入带到目录外。
- 只在写入前核对一次，核对和写入之间若被换成链接仍会跟随；调用方用独占创建或同目录临时文件改名收窄影响。
  将来收紧这条规则只改这里。

`guard:shared-implementations` 的 `CONVERSATION-subdirectory-admission` 拦住在别处再写一份“建文件夹 + lstat”。
