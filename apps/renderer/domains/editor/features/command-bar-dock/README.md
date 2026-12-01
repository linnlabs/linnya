# Command Bar Dock

Markdown 底部格式栏可以收起成右下角字数左侧的胶囊，再从胶囊展开回底部居中的格式栏。本 feature 只负责两种形态之间的变形动画；
显隐状态仍归 [DocumentSettings](../DocumentSettings/README.md) 的 `menuBarVisible`，格式栏与胶囊的位置由 `DocumentPane` 决定。

## 动画怎么做

- `useCommandBarDockMorph` 观察“是否展开”。切换前（Vue pre flush）旧元素还在 DOM 里：记下它相对文档区的位置、底色、阴影、圆角，
  并克隆一份不可交互的内容快照；切换后（post flush，浏览器绘制前）先把新元素藏起来，量出它的位置。
- 一层临时表面带着旧元素的外观，从旧位置滑到新位置，宽高和圆角同时过渡。新旧两份内容快照都在表面里居中：旧的一开始淡出，淡完接着淡入新的（接力交叉淡化，外框不会空着滑）；
  到位后直接换成真元素，底色和阴影不会叠两层。
- 不管切换来自哪里（格式栏末尾按钮、胶囊、设置页开关）都走同一条动画；按钮本身只调用 store action。

## 约束

- 时长与缓动直接读设计令牌（`--duration-long`、`--ease-standard` 等）。系统开启“减少动态效果”时令牌变成 0.01ms，这里据此跳过变形，直接切换。
- 胶囊与格式栏必须使用同一组表面令牌（`--color-bg-default`、`--shadow-command-bar`），否则移除表面的那一帧会跳。
- 圆角按元素实际能显示的最大值插值：胶囊用的是 `--radius-full`（9999px），直接插值会让宽条一开始就变成两端全圆。
- 动画进行中再次切换，先让上一次立即落定再开始新的一次，不会留下表面或被藏起的元素。

实测入口：Desktop 探针 `record curve --target '.command-bar-dock-morph' --props width,transform` 配合点击收起/胶囊。
