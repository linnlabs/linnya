# 输入框草稿

没发出去的正文、引用和图片跟着所属的对话走：切到另一段对话看到它自己的草稿，切回来原样还在。只在内存里保存，重启不保留。

## 归属

归属键由 `conversationState.composerDraftOwner` 从当前位置直接算出：发过消息的对话用对话编号，新对话按工作区 scope 各一份。没有“当前草稿”这份状态，所以切换对话时没有保存和换上的步骤，也不会漏掉某个入口。

选 Agent、改权限会让新对话提前拿到编号，但没发过消息的对话不在历史列表里，离开后找不回来。所以在第一条消息提交之前，草稿一直算“新对话”的；发送失败、没发出去也同样能接着写。

新对话不用 client-notices 的草稿键。那个键带创建时刻，每点一次“新对话”就变；草稿要在用户看完别的对话、再点“新对话”时还能接着写。

## 谁存什么

- 正文在 `conversationState`，引用在 [composer-references](../composer-references/index.ts) 的 store，图片在 [image-attachments](../image-attachments/index.ts) 的 store，都按归属键存放。
- 本 feature 只编排两个涉及三份内容的时刻：`assignComposerDraftToConversation` 在第一条消息提交时把草稿改记到对话编号名下，`discardComposerDraft` 在删除对话时释放。
- 编辑器只是正文的视图。归属变化时 `useComposerEditor` 清空撤销历史，避免把上一段对话的字撤销回来。

## 等网络后才写入的内容

用户随时可能切走，所以这些写入不能用“当前草稿”：

- 消息提交后按提交的对话编号清理正文、引用和图片。
- 插话失败时，正文放回发起插话的那一份。
- 图片上传结果按图片编号写回。预览 URL 与暂存文件只在移除、提交或删除对话时释放，切换对话和项目都不释放。
