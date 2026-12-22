# Shared Suggestion Popup

`shared/suggestion-popup/` 是随输入弹出的建议菜单的共同部分，编辑器的斜杠菜单、@ 文档引用、文献引用和对话输入框的 @ 引用都用它，落点、进场、筛选期间的表现和关闭方式因此一致：

- `SuggestionPopup`：定位外壳，并在点了菜单以外的地方时发出 `dismiss`。
- `createSuggestionPopupRenderer`：Tiptap Suggestion 的 `render`，把菜单挂到 body、随输入更新、转交按键、退出时卸载。

## 规则

- 以触发文字的矩形为虚拟锚点，经 renderer-ui 的 [`useAnchoredPosition`](../../../../packages/renderer-ui/README.md#锚定浮层定位) 定位：下方优先，左缘对齐，相距 6px，放不下翻到上方，跟随滚动与缩放。
- 进场只有一层，由插槽里 `CustomSelect` 自带的 `DropdownTransition` 播放。外壳和调用方都不写动画，也不包 `<Transition>`。
- 候选用 `CustomSelect` 手动模式，并且必须传 `:auto-focus-option="false"`：焦点要一直留在输入处，否则菜单一出现，接着敲的字和 Esc 都到不了编辑器。
- 查询期间保持上一次的候选，查到再更新。Suggestion 每敲一个字都先送一次空列表，照着渲染菜单会先缩成空再撑开。
- 没有匹配时显示一句提示，不留空白框，也不接管键盘：回车照输入处自己的规则走，编辑器换行，对话发送。
- 按 Esc、点菜单以外的任何地方（包括输入处的文字和编辑器以外）都退出这次建议，敲下的文字留在原处。

## 边界

- 共享层不认识候选内容，不决定提示文字、宽度与列表高度。
- 调用方提供菜单组件：根节点是 `SuggestionPopup`，把它的 `dismiss` 往上发，公开 `onKeyDown`；并给每个 Suggestion 单独的 `PluginKey`，点别处时凭它只退出这一个。
- 输入处要知道菜单是否接管键盘时（对话输入框据此决定回车发不发送）用 `onOpenChange`。
- 放在 `shared/` 而不是 `@linnya/renderer-ui`：它的输入是 Tiptap Suggestion 的 `clientRect`，只有宿主的两个输入面使用。插件需要同样的菜单时再提升为公开组件。

改动后运行 `pnpm -s probe accept suggestion-menu`，它逐帧检查进场层数与锚点，并用真实按键检查焦点、筛选、连续敲字时的高度、没有匹配、选中与关闭。
