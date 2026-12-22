# Shared Suggestion Popup

`shared/suggestion-popup/` 只有一个组件 `SuggestionPopup`：随输入弹出的建议菜单的定位外壳。编辑器的斜杠菜单、@ 文档引用、文献引用和对话输入框的 @ 引用共用它，四处的落点与进场因此一致。

## 规则

- 以触发文字的矩形为虚拟锚点，经 renderer-ui 的 [`useAnchoredPosition`](../../../../packages/renderer-ui/README.md#锚定浮层定位) 定位：下方优先，左缘对齐，相距 6px，放不下翻到上方，跟随滚动与缩放。
- 进场只有一层，由插槽里 `CustomSelect` 自带的 `DropdownTransition` 播放。外壳和调用方都不写动画，也不包 `<Transition>`。
- 候选用 `CustomSelect` 手动模式，并且必须传 `:auto-focus-option="false"`：焦点要一直留在输入处，否则菜单一出现，接着敲的字和 Esc 都到不了编辑器。

## 边界

- 共享层不认识候选内容，不持有打开状态，不决定宽度与列表高度，也不处理键盘和点别处关闭。
- 调用方负责：把组件挂到 body、把按键转交给菜单、在 Suggestion 退出时卸载。
- 放在 `shared/` 而不是 `@linnya/renderer-ui`：它的输入是 Tiptap Suggestion 的 `clientRect`，只有宿主的两个输入面使用。插件需要同样的菜单时再提升为公开组件。

改动后运行 `pnpm -s probe accept suggestion-menu`，它逐帧检查进场层数与锚点，并用真实按键检查焦点、筛选、选中与关闭。
