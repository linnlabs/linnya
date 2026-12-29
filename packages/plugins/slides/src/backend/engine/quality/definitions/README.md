# Slides quality finding contract

本目录拥有 Slides 质量问题的正式内部合同。quality 规则先产生可复算事实，再由 inspection 补齐节点与源码身份，最终必须通过 `DiagnosticFindingSchema`；Agent 与 CLI 只能投影已接纳的 finding，不能从自由文案反推事实。

注册插件时只引入诊断入口。第一次接纳 finding 时由 Zod 惰性建立并缓存完整判别联合。页码、来源和节点标识可跨分支复用，证据、级别和复验顺序仍按 code 逐项验证。

## 公共结构

`DiagnosticFinding` 只包含问题身份、级别、受影响页、严格 evidence、源码引用、可选根因键和修复验证合同。它不包含自由 `message`、`suggestion` 或任意 metadata。

- `DiagnosticNodeRef` 只保留节点 id、kind、单行 label、最终 box、z-index 和 parent id。
- `node_bounds` 的四边余量与越界方向按页面投影计算，包含父组变换和旋转。节点引用的 `finalBox` 仍与场景树中的布局框一致。`node_size` 用旋转前的原宽高判断是否分配了空间。
- `DiagnosticSourceRef` 只表示作者应修改的一个 `deck.js` 位置，并严格区分 `direct_creation / shared_creation / slide / unavailable`。`shared_creation` 表示同一范围在完整快照中创建多个最终节点；没有源码时必须说明原因，不能伪造行号，也不并列返回工厂位置与调用位置。
- remediation 只表达 `fix / review / informational`、目标节点和 `inspect / render` 复验方式。自然语言行动由 inspection 投影。
- scope 与 category 不写入 finding，由 code registry 唯一派生。

## 行动优先级

`P0 / P1 / P2` 是 inspection 对既有事实的派生顺序，不是 `DiagnosticFinding` 的新字段，也不替代
`severity / confidence / remediation`：

| 优先级 | 派生条件 | Agent 动作 |
| --- | --- | --- |
| P0 | `warning + high confidence + fix` | 先修确定性布局、文本、字体不可用等问题，再复验 |
| P1 | 其他 `warning` 中需要修复，或 high-confidence fidelity 复核项 | 先核对证据与 render，再决定修改 |
| P2 | 其余设计意图、审美与低风险提示 | 结合最终像素判断，不机械清零 |

唯一派生函数是 `classifyDiagnosticPriority()`。CLI 可以序列化该派生值方便筛选，Agent observation
按它排序；quality producer 不写 priority，Renderer 也不自行重算。

## Evidence families

| family | 必须回答的问题 |
| --- | --- |
| `node_bounds / node_size` | 哪个节点、最终几何、阈值与违反方向 |
| `node_overlap / origin_stacking` | 哪些节点、相交或共同锚点、设计意图证据；`text_decoration_collision` 的相交区域来自细装饰形状与最终文字行占位，而不是整个文本框 |
| `constraint_delta / parent_overflow` | 哪个父约束、声明值与最终值、直接后果 |
| `container_overflow` | 哪段文字越出了推断出的哪个垫底形状、越出哪几条边、最大越出量与越出行数 |
| `text_layout` | 最终或估算断行、内容尺寸与溢出事实；最终布局保留 `advanceSource`；表格内另给 `rows[row][column]`，自动断行末行孤字另给 paragraph 和 orphan text |
| `scalar_metric / margin_balance / visual_anchor` | 页级指标、样本、阈值和比较方向 |
| `font_inventory / font_resolution` | 字体解析清单或明确替换事实 |
| `color_palette / hue_drift / color_contrast` | 色彩样本、跨页漂移或对比度推断；对比度另给取样点总数与低于阈值的点数，`containerInference` 区分按形状推断（`topmost_shape_under_text`，必须带容器）与读渲染底图（`rendered_backdrop`，没垫东西的页面底可以不带容器） |
| `image_aspect / chart_readability` | 图片比例，或图表身份通道与标签物理容量 |
| `slide_similarity / content_presence / text_pattern` | 对应的窄业务测量与候选对象 |

逐 code 的 scope、category、evidence family、允许级别和复验策略以 [`diagnosticFindingRegistry.ts`](./diagnosticFindingRegistry.ts) 为唯一真值源。阈值仍归各 lint rule，不应搬进 registry。

`text_layout.basis = finalized` 只表示布局已经完成，不能据此认定字宽来自真实字体。此时 `advanceSource` 原样记录最终布局的 `harfbuzz / pretext / heuristic`：前两者的 `text_overflow_risk` 是 high-confidence，heuristic 则为 medium-confidence，分别派生 P0 / P1。旧 imported 文本仅有盒估算时保留 `basis = estimated` 与 medium-confidence，不推测 cluster advance 来源。分级不会抹去溢出方向、行宽或行数证据，也不改变布局。

## 新规则准入

新增 code 必须同时完成：注册唯一 policy、绑定严格 evidence、提供生产 fixture、证明 runtime admission 拒绝错配，并在 inspection 与 CLI 投影中穷尽接入。新增 remediation policy 还必须验证派生 priority 是否符合行动顺序。若现有 evidence 无法准确表达事实，应先扩展正式合同；禁止先上线 message-only warning。

上游证据来源与限制见 [`../README.md`](../README.md)。模型可见的低 token 投影见 [`../../../features/presentationInspection/README.md`](../../../features/presentationInspection/README.md)，完整机器报告见 [`../../../features/presentationCli/README.md`](../../../features/presentationCli/README.md)。

生成内容可显式声明 `background / decoration`，空间规则共用角色判定；越界仍保留 evidence，但该角色降为 info，节点 bleed 范围内不报告越界。文字后方 opacity ≤ 0.15 的细线及相交比例低于 5% 的细线不按确定遮挡报告。页脚/来源/页码不参与正文字体层级统计；纯符号的补字字体不增加正文 family 数量，替换和未解析事实仍可观察。CLI finding 外包络的 `action` 复用 inspection 处置目录，不扩展本层 strict schema。

`out_of_bounds` 的 registry 因而同时准入 `warning / info`，置信度仍仅为 high：普通内容越界派生 P0，显式背景/装饰越界派生 P2。涉及角色或严重度的生产回归必须覆盖到 inspection 的正式 finding admission，不能只断言 LayoutLint 的中间 draft；否则会出现规则已正确保留设计意图、最终整次检查却被合同拒绝的漂移。
