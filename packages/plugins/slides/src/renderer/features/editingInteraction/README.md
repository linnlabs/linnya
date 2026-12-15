# Slides 编辑交互会话

`editingInteraction` 是有限编辑的交互编排 owner：统一画布选择、拖动、原位文字输入、IME、退出和失败草稿恢复。它消费 `manualEditing` 的作者目标、命中／视觉规则与提交端口，消费 `textEditing` 的 DOM 目标合同。两个下游 feature 都不反向依赖本模块。

## 两种独立生命周期

- **输入会话**：`idle → editing → idle`，`editing` 内明确保存 sessionId、目标、draft、baseline、composing 和 finishRequested。结束输入是同步动作，不等待 IPC、编译、刷新或画面呈现。
- **异步写入**：由 `manualEditing/useManualEditQueue` 独立负责。入队返回带 clientOperationId 的 ticket，最终明确返回 presented、failed、blocked 或 cancelled。每个已完成动作独占 commandId 与撤销边界；拖动和方向键重复仅在当前手势内累计。

点击 B 时先结束 A 的输入，再立即选择 B；A 的内容成为无焦点预览。再次双击 A 读取最近的本地内容。回执只按 clientOperationId 结算对应预览，不能关闭、覆盖或重新聚焦当前会话。选择、输入和队列之间没有全局 pending 布尔边沿，也没有超时解锁。

## 边界和不变量

- 交互入口集中在 `useSlideEditingInteraction`；指针会话锁定按下时的作者层级，低层 resize gesture 继续由 manualEditing 负责。输入期间不显示 resize/对象属性 controls；独立 Text 的非空文字选区可以显示局部文字工具条，DOM pointer 事件不冒泡为画布拖动。
- 普通 Enter 交给对应输入视图换行（Text 使用 ProseMirror hard_break，Shape 使用原生 textarea）；Ctrl/Cmd+Enter 结束输入；Escape 与 Ctrl/Cmd+Enter 一样结束输入并保留文字（输入法组字期间交给输入法）。快捷键或显式画布点击可以把焦点交回画布，后台结果绝不执行 focus。
- IME 确认键不提交。组合输入期间的 blur 记录 finishRequested；compositionend 先接纳 DOM 最终值，再完成交接，避免丢最后一个字。
- 文本预览使用 `pointer-events: none`，不形成输入框或命中目标。它随统一作者几何的移动、尺寸和样式投影更新，包括尚未松手的 resize 临时值；删除预览会隐藏相关文字。正式帧到达后撤下，只保留一份可见文字。
- 预览是会话内草稿，不修改 RenderModel，不是第二份可写文档模型，也不参与 compiler。DOM 的换行外观不是最终 HarfBuzz 排版；重排和 autofit 仍由正式编译负责。正常文档关闭先走 documentRuntime 保存屏障；失败或未完成 IME 确认时阻止关闭。进程异常退出／开发热重载不保证草稿持久化。
- 写入失败保留该目标最新的文字，用户双击即可继续或原样重试。失败草稿存在期间舞台横幅常驻（后续动作清掉失败原因后仍显示“未保存文字已保留”），并提供“放弃未保存的文字”：`discardFailedDrafts` 不写入、不再确认，只丢掉失败的文字，正在排队保存的文字和其他对象上的输入不受影响；正在重新编辑的失败草稿直接收起，不会在结束输入时再提交。构建持续失败或对象已被外部删除、草稿再也打不开时，这是离开文稿的出路。把保留的文字改回已保存内容再结束输入，同样作废草稿、不再写入。失败不会把用户从其他对象拉回来。后续依赖意图收到 blocked，界面明确说明未提交；不能默默用旧版本继续写入。
- 文档切换由 Host 先等待保存，再由页面装配层重置交互 store；页内切换只结束当前输入，保留同一文档待结算的草稿。视觉版本刷新只更新编辑几何，不能覆盖当前 draft 或 baseline。

## 模块布局

| 位置 | 职责 |
| --- | --- |
| definitions | 会话、临时文字展示和入口端口合同 |
| functions | 开始会话、按操作身份结算、临时文字几何投影 |
| store | 同步持有并替换会话和文字预览，不发 IPC，不控制焦点 |
| orchestration | 选择／手势和输入交接，关联 ticket，执行局部焦点效果 |

## 参考设计

[tldraw Editor](https://tldraw.dev/sdk-features/editor) 与 [Input handling](https://tldraw.dev/sdk-features/input-handling) 将工具交互状态和文档状态分开；这里借鉴明确状态所有权、统一事件入口，而不引入整个编辑器或新的状态机依赖。[Konva Editable Text](https://konvajs.org/docs/sandbox/Editable_Text.html) 使用 DOM 输入叠在 Canvas 之上；这里复用原生 textarea 的输入法、换行和选区能力，并为异步写入补全独立回执生命周期。

## 验证

- `orchestration/useSlideEditingInteraction.test.ts` 验证父级优先、兄弟切换、背景、位移／尺寸投影、删除，以及保存等待期间的立即选择。
- `orchestration/editingWorkflow.test.ts` 组合生产输入会话与真实提交队列，覆盖延迟响应／视觉帧、同目标重入、独立动作回执、同步拒绝、失败草稿、依赖失败、刷新重试、文档 A→B→A 的迟到响应和 IME。
- `smoke:preview-transitions` 在 Electron 原生输入下挂载完整生产 SlideStage 和同一提交队列，只替换 IPC／文稿读取端口。检查普通 Text／Shape 的 Enter 和命令身份、双击 Shape、外部点击、Ctrl+Enter、Escape、IME 事件、等待中再次编辑、旧回执不夺焦点、失败恢复及 Stage 正式帧结算；另验证待保存文字在 resize 过程中实时更新尺寸／垂直对齐，Escape 取消拉伸并恢复；保留原有属性和 resize 冒烟。
- 这些合成文稿测试不替代默认用户文稿的保存、重新打开、历史或导出验收。

## 诊断日志

启用 `localStorage['linnya.slides.debug'] = 'verbose'` 后，`EditingInteraction` 记录 text_open、text_handoff、text_settled；`ManualEditQueue` 记录 clientOperationIds 到 commandId 的绑定及结算。与既有 ManualEditTrace 串联，不记录用户文字或源码。

## 富文本草稿

独立 Text 的 draft／baseline／无焦点 presentation 持有源码同型的字符串或文字 run 数组；Shape 仍保持字符串。范围格式修改只更新这一会话草稿，不单独入队、不用字符串覆盖带样式正文。结束会话经既有 set_text_content 命令一次写入完整值；基线比较覆盖正文与局部样式，失败草稿、同目标重入和旧回执结算沿用原有身份规则。工具条失焦与数字 change 的先后由 textEditing 的焦点区域协调，不引入第二套保存状态。

正文 intent 同时携带完整值的类型化预览，与整框样式按队列原顺序投影。pending presentation 读取统一作者值和几何；重入会话使用这一已经投影的草稿，不能再回到 store 中未包含后续整框格式的原始 draft。失败草稿仍保留自己的完整值用于恢复，旧回执按操作身份结算，输入中的正文不随后台帧刷新被重置。

## 键盘与可编辑状态

画布方向键在有选区时按幻灯片坐标微移 1 CSS px（Shift 为 10 px），不受 zoom 影响；长按重复在 keyup/失焦/选择交接时合为一次命令。Escape 先取消当前拖动或键盘微移，再取消选区。没有对象选区时上下方向键翻页，PageUp/PageDown 显式翻页。文本、输入法、菜单、表单和按钮保留自身按键。画布没有编辑模式：可选性只取决于当前画面是否为生成文稿的正式帧；`canMutate` 为 false 时仍可选中（供 AI 使用），但不平移、不删除、不进入文字输入，方向键交还翻页。空白页同样可编辑。

## 多选、框选与吸附

Shift 点击切换成员；空白处拖动只选完全框住的对象（外层没框全时，其中被框住的子对象入选），Shift 框选追加。框选取消恢复按下前的集合。多选拖动/微移/删除提交单个 batch，祖先与后代不同时入选。对齐线比较页边、页中心和未选对象的边/中心，阈值为 6 个屏幕像素；`snapCanvasTranslation` 同时给出线的范围（对齐页面贯穿整页，对齐对象只连接两者），画成品红实线；Shift 锁定主轴，Alt 临时跳过吸附。显示的最终 delta 就是提交值。

## 原生画布冒烟

`canvasSelectionSmoke` 使用原生 Chromium 指针与键盘，覆盖 Shift 多选、框选/群组拖动取消、连续 12 次方向键只产生一次原子命令和外围留白取消。其 IPC 受控；实际源码/SQLite/撤销/资源保留由后端集成场景验证。
