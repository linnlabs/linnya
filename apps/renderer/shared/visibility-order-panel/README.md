# Visibility Order Panel

`shared/visibility-order-panel/` 是项目概览“显示的列”面板与侧边栏“自定义侧边栏”面板共用的纯展示交互组件。它不依赖任何 `app/` 或 `domains/` 状态，只接收受控条目列表和文案并上抛意图事件。

## 合同

- Props：
  - `items`: `readonly VisibilityOrderPanelItem<Id>[]`（`{ id, label, icon?, visible }`）
  - `heading`: 顶部标题文案
  - `resetLabel`: 底部恢复默认按钮文案
  - `resetDisabled`: 恢复默认按钮是否禁用（默认 `false`）
- Events：
  - `toggle(id)`: 点击任意条目切换显隐
  - `move(id, targetId)`: 拖动或按 `Alt+↑/↓` 调换显示组顺序
  - `reset()`: 点击恢复默认

## 交互

- 显示组条目带拖动手柄和右侧对勾，支持拖动换位及 `Alt+↑/↓` 键盘排序；拖动时被拖行变淡，落点提示线随方向画在目标行上方（从下往上拖）或下方（从上往下拖）。
- 隐藏组条目位于分隔线下方，灰显、不显示拖动手柄，点击重新显示。
- 行、标题、分隔线和底部按钮用 `@linnya/renderer-ui` 的浮层组件；外沿由外面的浮层给（`inset="list"` 或 `panel-inset="list"`），本组件不留。
- 浮层定位、开关、Escape 与焦点归还由各自调用方负责。
