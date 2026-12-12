# 公式块与内联公式

公式编辑状态由 `store/latexEditor.js` 持有，公开类型在 `definitions/latexEditor.ts`。`runtime.ts` 装配提交事务和延迟清理流程。store 仅暴露同步动作和读取编辑器的方法，不派发编辑器事务。

- **新建块公式**。格式栏和斜杠菜单共用转换命令。与选择图片一样，确认前保留原块和选区。斜杠触发词仍由菜单命令消费。`orchestration/latexBlockDraft.ts` 通过 ProseMirror 装饰在原位显示预览，面板的 `targetNodeId` 为空。取消或空白退出只移除预览，不产生正文变更或撤销记录。确认有效源码时沿用原块 ID，一次事务完成转换并独立成组。
- **已有公式与内联公式**。提交必须针对当前 NodeSelection 中同一 ID 的公式节点，单个事务更新源码并移动光标。取消时恢复原源码，光标回到公式后最近的可输入位置。块公式后没有文本位置时，选中公式所在的 `rootBlock`，可按 Enter 在下方新建段落继续输入。行内空节点沿用行内删除流程。
- **显示与校验**。新建预览和已有块共用 `ui/LatexBlockPreview.vue`。`functions/isLatexSourceValid.ts` 使用 KaTeX 校验源码。面板调用方等待提交结果后决定焦点，隐藏和取消保留原有 10ms 清理节奏。
