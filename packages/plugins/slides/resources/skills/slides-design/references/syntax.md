# deck.js 正式语法说明

本文解释 deck.js 的组织方式和字段语义。精确工厂签名、节点属性与联合类型以 [`layoutPrimitives.d.ts`](./layoutPrimitives.d.ts) 为准；完整写法从 [`examples/`](./examples/) 中选择经过检查的 `.js` 起点。

## 1. Source 与 deck 顶层

deck.js 是 sandbox 中执行的 plain JavaScript，不是 TypeScript 或模块：

- 不使用 `import`、`require`、类型注解、`interface`、`type` 或 `as Type`；
- 可直接使用 sandbox globals，例如 `SLIDE_W`、`SLIDE_H`、`DECK_DESIGN`、`CHART_PRESETS`、各类 `create*` 工厂和 `compose`；
- 顶层显式创建每一页；一个顶层 `createSlide()` 对应一页；
- 最后只调用一次 `compose({ title, layout?, theme?, slides })`，并把所有页面按顺序传入 `slides`；
- 不用 helper、循环或回调间接制造顶层页面，否则源码页定位与诊断边界会失真。

每个示例都是一份可独立提交的完整 source。多个示例都有自己的顶层声明与 `compose()`，不能直接拼接；组合多页时，应在一份 source 中重新组织共享常量、页面变量和唯一的 `compose()`。[`complete-deck.js`](./examples/complete-deck.js) 展示多页结构。

## 2. 两种写法与它们的硬性区别

节点既可以用工厂的 config 参数创建，也可以先创建再逐个赋值属性：

- config 写法：`createShape({ fill: "#123456", width: 2 })`
- 属性写法：`const s = createShape(); s.fill = "#123456"; s.width = 2;`

正式主路径仍是“创建节点、设置属性、显式挂载、唯一 compose”，不会整体切换为 config-first。config object 是同一节点合同的兼容写法，适合把一个自包含节点集中成可精确替换的源码块；两种写法进入同一个 parser/compiler，不形成第二套 DeckSpec。同一节点尽量选择一种风格，不做无意义混写。

**两者在一处不等价，而且这一处会直接导致写入失败。**

deck.js 按 JavaScript 检查。在 JavaScript 中，对象字面量**赋值给属性**时，其中的字符串会被放宽成 `string`，无法再匹配 `"linear"`、`"polygon"`、`"dash"` 这类字面量类型；而**作为函数参数**传入时不会被放宽。因此：

| 目标字段 | config 参数 | 属性赋值 |
|---|---|---|
| 值是字符串、数字、布尔 | 可用 | 可用 |
| 值是对象，且内部**不含**字面量联合字段 | 可用 | 可用 |
| 值是对象，且内部**含**字面量联合字段 | 可用 | **报错** |

含字面量联合字段的对象包括：gradient（`type: "linear" \| "radial"`）、`geometry` 的对象形式（`type: "polygon"` 等）、`border` 带 `dash`、`src` 的对象形式（`kind: "external_url"` 等）、`background` 带 `gradient`。这些**必须**写在工厂的 config 参数里：

- 对：`createShape({ fill: { type: "linear", angle: 90, stops: [...] } })`
- 错：`const s = createShape(); s.fill = { type: "linear", ... };`
- 对：`createSlide({ background: { gradient: { type: "linear", ... } } })`
- 错：`const s = createSlide(); s.background = { gradient: { type: "linear", ... } };`

同理，把这类对象先存进变量再传进 config 也会失败，因为放宽在赋值给变量时就已经发生：

```text
错：const g = { type: "linear", ... };  createShape({ fill: g })
对：function band(a, b) { return createShape({ fill: { type: "linear", angle: 90, stops: [
      { color: a, position: 0 }, { color: b, position: 1 } ] } }); }
```

需要在多处复用同一套渐变或几何时，**复用返回节点的工厂函数，而不是复用配置对象**。`media-and-paint.js` 的每个 helper 都是这个写法。

其余字段（`fontSize`、`color`、`flex`、`padding`、`position = "absolute"`、`textAlign`、`maskShape` 等裸字面量）两种写法都可以，按可读性选择即可。

## 3. 页面、容器与父子关系

`createSlide()` 创建页面，`createFrame()` 创建容器。两者都是 Flex 容器；子节点只有经过父级 `.add(...)` 才属于文稿。所有可见作者对象默认获得系统编辑身份，无需手工补 key。需要明确的数据身份时仍可使用 `createSlide({ slideKey: "overview" })` 和 `createText({ editKey: "headline", content: "标题" })`。系统首次人工保存会写入 `/*@slides-id:…*/` 注释，页面身份也由该注释固定。已有 `@slides-id`／`@slides-generation` 标记、人工值、`additions` 与 `paintOrder` 必须保留；复制独立对象时不能复制其标记或 key。循环实例没有明确稳定 key 时，生成程序变化会停用原人工值，不能按相同文字、位置或序号重绑。显式 `slideKey` 在整份文稿唯一，`editKey` 在所属页面唯一；两者不能从页码、数组下标、源码行或显示文字临时生成。

`compose({ manualEdits })` 保存已经提交的前端人工值。version 2 支持 Text 完整正文（字符串或带局部 style 的文字 run 数组）与字号／颜色、带字 Shape 的完整纯文本（同一 shape 记录的 content）、Frame／Shape 纯色、Shape／Image 视觉尺寸、各作者目标累计位移，以及删除任意具备 `editKey` 的作者目标；普通目标删除自身，Frame 删除完整作者子树。位移和尺寸单位是 inches。一个目标的删除值与内容、样式、尺寸和位移互斥；记录是当前值，不是不断追加的操作日志，同一页不能重复写同一个 `editKey`。Agent 修改已有对象时须同时查看对应人工值；正文已有 content 覆盖时，应更新该完整值，避免只修改初始节点而被已有人工值覆盖。Text 中显式 `run.style` 优先于节点或人工记录中继承的字号／颜色；统一整框格式时须同步修改全部 run 的对应字段，保留其他字段。前端整框操作会基于当前修订自动写入这一完整作者值，不改变旧文稿的继承规则。不要手写 arbitrary property path、JSON Patch 或引擎 option。完整、参与 typecheck 的写法见 [`manual-edits.js`](./examples/manual-edits.js)。同一页记录里的 `additions` 是用户在编辑器中插入的文字、形状和图片（各自带 `editKey` 与 inches 单位的 `box`），`paintOrder` 是用户调整过的同级绘制顺序；它们与页面上的其他对象同等重要。改稿时必须原样保留，不要因为在源码里找不到对应的 `create*` 调用而删除；需要修改插入对象时改对应 `additions` 条目，需要删除时整条移除。

Slide 的 `background` 支持纯色、图片或 gradient 三选一，`notes` 用于演讲者备注。Frame/Slide 的 `backgroundColor`、`border`、`borderRadius` 会生成容器装饰 Shape，`opacity` 只作用于这层装饰的 fill；它们不影响页面 background、子节点或 `.add(...)` 关系。容器也可以写 `shadow`（写法同 Image，见 §8），投影跟着圆角轮廓走；必须同时有 `backgroundColor` 或 `border`，否则编译失败。

常用容器字段包括 `flexDirection`、`justifyContent`、`alignItems`、`gap`、`padding`、`flex`、固定宽高、背景和边框。先用 Flex 表达主结构，例如页头、内容区、卡片行列和页脚；只有确实要脱离文档流的装饰、角标或精确覆盖层才用 absolute。

节点的声明顺序不等于挂载关系。写入自检出现 `LAYOUT_UNATTACHED_*` 时，先检查是否遗漏 `.add(...)`，不要机械地把节点改为 absolute。

## 4. 坐标、尺寸与布局

Flex 子项可以使用 `flex`、`width`、`height`、margin 与父容器的 gap/padding。尺寸可使用英寸数值或类型声明允许的百分比字符串。

绝对定位节点把 `position` 设为 `"absolute"`，再使用 `x/y/w/h` 或 `left/top/right/bottom/width/height` 中与目标约束一致的一组字段。数值单位为英寸；百分比字符串相对父容器。不要同时维护互相冲突的两套边界。

需要循环计算“坐标 + 文本 + 颜色”等混合记录时，使用 `[{ x: 1, label: "阶段 A", color: "#..." }]` 这类具名对象；不要用 `[1, "阶段 A", "#..."]` 异构 tuple 再解构做算术，plain JavaScript typecheck 会把元素推断为联合类型。页面内循环创建叶子节点是支持的，`timeline.js` 是可执行示例；只有顶层页面必须逐个显式 `createSlide()`。

`compose({ layout })` 接受 `"16x9"`（10 × 5.625 英寸）、`"16x10"`（10 × 6.25）、`"4x3"`（10 × 7.5），也接受文稿级自定义物理尺寸 `{ width, height, unit: "in" }`。自定义宽高各为 1–56 英寸；整份文稿共用一个尺寸，不支持逐页混用。需要海报、竖版报告或方形画布时应直接声明真实尺寸，不要用比例字符串猜测物理大小。PowerPoint 默认宽屏 13.333 × 7.5 英寸不是 `"16x9"` preset，需要时写成自定义尺寸。

`SLIDE_W = 10`、`SLIDE_H = 5.625` 是 sandbox 注入的 **16:9 参考常量**，不是由本次 `compose({ layout })` 预先计算的当前画布；声明自定义尺寸后它们仍是 10 与 5.625。非 16:9 或自定义尺寸的文稿优先用 Flex、百分比和父容器约束；不要拿这两个常量铺满页面。若必须做全页 absolute 布局，应使用所声明 layout 的真实英寸宽高，并在整份 source 中保持一致。

## 5. 内容节点地图

| 节点 | 工厂 | 适用场景 |
|---|---|---|
| Text | `createText(text)` | 标题、正文、标签、数字和说明 |
| Shape | `createShape(config?)` | 色块、分隔线、几何图形和装饰 |
| Image | `createImage(src)` | 图片、背景图和图标资产 |
| SVG Graphic | `createSvgGraphic(sourceOrConfig)` | 复杂流程、架构和机制示意图 |
| Brush Artwork | `createBrushArtwork(config)` | 手绘笔触、纸面边框和水彩色块 |
| Formula | `createFormula(latexOrConfig)` | 独立、可在 PowerPoint 中编辑的原生数学公式 |
| Chart | `createChart(preset?)` | 结构化数据图表 |
| Table | `createTable()` | 表头与二维 rows 数据 |
| Frame | `createFrame()` | 分组、Flex 布局和卡片容器 |
| Spacer | `createSpacer()` | 在 Flex 流中分配空白 |

节点的精确属性不在本文复制。需要修改不熟悉的字段时，先读 `.d.ts`，不要根据 CSS、DOM、PptxGenJS 或旧示例猜属性。

### 5.1 公开能力边界

| 等级 | 字段或写法 | Agent 行为 |
|---|---|---|
| 正式 | 本文与 `.d.ts` 中的 `Layout*Config`、`compose()`、`create*()` | 新代码使用；会被 typecheck 与 compiler 验证 |
| 兼容 | `chartData`、`tableData`、`datasets`、`xLabels`、Text 的 `bold/italic/underline/align/valign/lineSpacing` 旧别名 | 只用于理解和维护旧 source；不要主动生成 |
| 稳定编辑身份 | Slide 使用 `slideKey`；作者对象使用 `editKey` | 新文稿必须显式、稳定、唯一；不要使用随机值或执行序号 |
| 内部/不支持 | `_type`、`children`、`_sourceSpan`、`_authoringRef`、`styleDecision`、`chartOptions`、`tableOptions`、`editPresentation` | 不要写；工厂 config 不接受，部分字段也不可赋值 |
| 猜测式语法 | `style`、`style.gradient`、`shapeType`、`zIndex`、Text 的 `transparency`、任意 CSS/PptxGenJS 字段 | 不支持；改用本文对应的正式字段 |

工厂返回节点上的 `_type` 与 `children` 由运行时创建，`_sourceSpan` 与 `_authoringRef` 由源码定位及编译链维护。它们出现在 node 类型中是为了让编译器理解运行时对象，不是 authoring 输入。`Layout*Config` 才是可传给工厂的字段全集。

## 6. Text

流式横排 Text 的自动高度包含各片段、行内公式和实际内边距。文本框的背景和边框跟随同一文字对象，整框改为纯色会替换渐变或空心填充，保留字形描边、阴影与透明度。常用字段包括字体族、字号、粗细、字体样式、颜色、对齐、行高、字间距（`letterSpacing`，单位 pt）与尺寸。`padding` 按英寸设置文本框内边距。单个数字设置四边，对象可独立设置 `top/right/bottom/left`；未指定的边保留默认值（左右各 0.1，上下各 0.05）。窄标签可写 `createText({ content: "中文", width: 0.68, fontSize: 22, padding: 0 })`。字形的渐变、空心、投影与透明度见下文“字形效果”。

Text 的宽度语义与 PowerPoint 一致：

- 放在 Flex 流中，或显式设置 `width` / `w` / `maxWidth` / 左右边界时，文本框宽度固定，超出后自动换行；正文、标题和段落使用这种写法。
- 绝对定位且不设置任何横向宽度约束时，文本框按内容自动变宽，不自动换行；页码、`01` 这类序号和短标签优先使用这种写法。靠右放置时设置 `right`，不要为它猜一个很窄的 `width`。
- 文本中的 `\n` 始终是作者主动换行；需要固定断行位置时直接写入内容。

无论哪种模式，显式设置高度时都要给实际行数留下足够空间；不确定时可以让系统测量高度。

`createText()` 也接受 run 数组，用于在一段文字内混合样式：`createText([{ text: "结论：", style: { bold: true } }, { text: "…" }])`。前端可对纯文字 run 数组原位改字，并选中部分文字修改字号／颜色，保存时仍写源码同型的完整正文。含公式的正文与 Shape 分段样式不在当前前端编辑范围。文字 run 只能有 `text` 与可选的 `style`；把 `bold/color` 等写在 run 顶层不支持。run style 的精确字段见 `.d.ts`。

行距是段落属性，对整个 Text 生效，富文本 run 没有行距：Text 节点使用 `lineHeight: 1.2`，数字是 PowerPoint 的行距倍数，不是 CSS line-height：1 为单倍行距，行高已是字号的 1.2 倍（旧 source 的 `lineSpacing: 1.2` 只是同义别名）。不要给 run 写 `style.lineSpacing`（旧稿里残留的会被忽略并提示），也不要把带 `kind` 的对象赋给 Text 节点；需要调整行距就改整个 Text 的 `lineHeight`。

Text 可以用 `backgroundColor` 和纯色 `border: { color, width, dash? }` 装饰自己的盒子。圆角底或卡片阴影可用 Frame 包住 Text，Frame 的 `padding` 控制子元素布局。

### 字形效果

标题、封面大字和装饰字可以给整个 Text 加字形效果，写在 `createText({ … })` 的 config 里（先创建再赋值会被 typecheck 放宽成 string）：

- `fill`：线性渐变（写法同 Shape `fill` 的 `linear`），或 `"none"` 只留描边的空心字。渐变按每行文字铺开：同一行里的多段文字共用一条，换行后下一行重新开始，所以多行标题的每行都是完整的一段渐变。纯色仍写 `color`；写了 `fill` 就不能再写 `color`，富文本 run 也不能单独写 `style.color`。
- `stroke`：`{ color, width }`，`width` 单位 pt。`fill: "none"` 时必须写。
- `shadow`：与 Image 同一种写法（§8），投影跟着字形走。
- `opacity`：0–1，只乘到字形填充和描边上，不影响投影；常用于淡淡的背景大字。

效果作用于整个文本框，不能只给其中一段；含行内公式的 Text 不能加效果。预览与 PowerPoint 一致，但 Keynote、WPS 等其他软件可能只显示纯色：正文、数据和关键信息不要只靠渐变或空心来传达。示例见 [`media-and-paint.js`](./examples/media-and-paint.js) 的 Paint 页。

主题字体放在 deck theme 中，局部字体只用于明确的层级或语言需求。不要在每个节点重复同一个全局字体。字体是否真实可用要通过 CLI `fonts check/list` 查询，不凭经验猜系统字体。

### 竖排

`writingMode: "vertical-rl"` 是原生竖排：汉字直立、西文旋转、列从右向左，导出为 PowerPoint 竖排文本框，不要用逐字 `\n` 模拟。不写 `height` 时每段一列、盒子随内容；写 `height` 时按高度自动换列。`textAlign` 控制列内上/中/下，`verticalAlign` 的 `top` / `middle` / `bottom` 控制列组靠右/居中/靠左。竖排只属于 Text：不支持行内公式，Shape 内文字不能竖排。

### 6.1 原生数学公式

独立公式使用 `createFormula()`。输入是受控 LaTeX，前端以同源矢量投影预览，导出 PPTX 后是可双击编辑的 Office Math，不是图片：

```text
const equation = createFormula({
  latex: "\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}",
  fontSize: 30,
  color: "#173B57",
  align: "center",
  altText: "一元二次方程求根公式",
});
```

独立公式会按可用宽高等比缩小。inspect 报公式字号过小时，先加宽或加高公式框，再检查预览。检查给出的是预览缩放后的有效字号，PowerPoint 会自行排版可编辑公式。

段内公式必须写成明确的 formula run，不扫描 `$...$`：

```text
const sentence = createText([
  { text: "由质能方程 " },
  { formula: { latex: "E=mc^2", altText: "质能方程" }, style: { fontSize: 24, color: "#173B57" } },
  { text: " 可知质量与能量等价。" },
]);
```

首期闭集覆盖常用符号、希腊字母、分式、二项式、根式、上下标、积分/求和、定界符、重音、矩阵、cases 和 aligned。不要使用 TeX package、用户宏、任意环境、MathML 或 OMML；不支持的命令会明确失败，不会显示 raw LaTeX 或降级成普通文本/图片。公式 atom 内部不可断行；过宽时应缩短公式、加宽文本框或把它改成独立 `createFormula()`，不要拆成多个 shape。

## 7. Shape、Paint 与层级

Shape 可表达填充、边框、透明度、旋转和几何类型。

**Paint 能力矩阵**（详见 §2 的写法约束，渐变必须写在 config 参数里）：

| 挂载位置 | 纯色 | 半透明纯色 | linear | radial |
|---|---|---|---|---|
| slide background | 是 | **无直接写法** | 是 | 是 |
| shape fill | 是 | 是 | 是 | 是 |
| shape border / 描边 | 是 | **无直接写法** | 是 | **否** |

- 纯色：`fill: "#123456"`；半透明纯色：`fill: { color: "#123456", transparency: 40 }`。Shape fill 的 `transparency` 是 0–100；Image 的同名字段是 0–1，不要混用。
- slide background 与纯色 border 没有半透明纯色对象。需要类似效果时，用带 stop opacity 的 gradient，或额外叠加 Shape；不要写 `{ color, transparency }` 猜测字段。
- 渐变至少两个 stop，`position` 在 0–1 之间非递减；stop 上还可以带 `opacity`（0–1）。重复 position 用于硬切色。
- `linear` 的 `angle` 以 0° 向右、90° 向下为基准，顺时针增长。
- `radial` 的 `center` / `radius` 是元素边界框内的归一化坐标，默认都是 0.5。
- 渐变描边写成 `border: { paint: { type: "linear", ... }, width: N }`；`border` 的纯色形式是 `{ color, width }`。radial 描边是明确不支持的能力边界，不要试图绕过。
- shape 的 `opacity` 只与 fill 相乘，不影响描边。
- `shadow`：与 Image 同一种写法（见 §8），投影跟着 `geometry` 的轮廓走，预览与 PPTX 一致。
- Shape 的 `opacity` 使用 0–1。`content` 可以是字符串或 rich runs；它适合形状内的短标签。需要独立对齐、内边距或复杂排版时，使用单独的 Text 覆盖在 Shape 上；同页有 Chart 或 Table 也保留分段样式。仅字符串内容支持在编辑器里改正文，形状内不支持行内公式。
- 正式颜色建议使用 `#RGB` / `#RRGGBB`；支持 `rgb(...)` / `rgba(...)` 的位置会在 admission 时归一化。不要使用 CSS 命名色、HSL、`#RRGGBBAA` 或 CSS `linear-gradient(...)` 字符串。需要 alpha 时使用该字段正式提供的 `transparency`、`opacity` 或 gradient stop opacity。

**几何**（`geometry`，同样必须写在 config 参数里）：

- preset 简写：`geometry: "star5"`。可用名称见 `.d.ts` 的 `PresetShapeName`，含 `rect`、`roundRect`、`ellipse`、`triangle`、`rightTriangle`、`diamond`、`pentagon`、`hexagon`、`star5`、`rightArrow`、`line`、`callout`、`parallelogram`、`trapezoid`、`nonIsoscelesTrapezoid`、`chevron`。轮廓与 PowerPoint 的同名形状一致：`hexagon` 是平顶、左右两尖；`hexagon`、`chevron`、`parallelogram`、`trapezoid`、`rightArrow` 的斜边和箭头按盒子短边计算，盒子拉长时斜角不变；`callout` 的尾巴伸出盒子下方约 1/8 高度，下方要留出空间。
- preset 完整形式：`geometry: { type: "preset", name: "chevron" }`。
- 参数化：`{ type: "regularPolygon", sides: 6, rotation? }`、`{ type: "trapezoid", topLeftInset, topRightInset }`、`{ type: "parallelogram", slant, direction? }`。inset 与 slant 都是相对宽度的比例。
- `{ type: "polygon", points: [...] }`：顶点使用 shape 内的归一化坐标（0–1），最多 256 点。
- `{ type: "path", viewBox, commands }`：需要曲线时使用，坐标属于自定义 viewBox，最多 512 条命令；命令类型为 `moveTo` / `lineTo` / `quadraticTo` / `cubicTo` / `close`。一份 path 可以有多个闭合子路径（每段 `moveTo` … `close`）：重叠处按奇偶规则挖空，用来画回字框、圆环、镂空花窗和分离的笔画；此时每一段都必须 `close`。
- 未提供 geometry 时默认为 `rect`。写错的 preset 名不会降级成矩形，会直接失败。

absolute 节点按父容器内的添加顺序形成层级。需要让装饰位于内容后方时，先添加装饰，再添加正文；不要依赖未声明的 z-index 字段。

每页可用一张原生磨砂卡片。给未旋转的矩形或圆角矩形设置 `backdrop: { blur: 6 }`，模糊半径以 pt 计，大于 0 且不超过 72。用 `fill` 和 `opacity` 设置卡面色调；不透明填充会遮住磨砂。移动卡片或修改下方图文后会重算。导出 PPTX 时只有效果区转成图片，原照片、文字和卡片形状仍可编辑。

## 8. Image

`createImage(src)` 的 source 必须是当前运行时能够读取的真实本地内容。可用形式：

- data URI：`"data:image/png;base64,…"`，或 `{ kind: "data_uri", dataUri }`；
- 绝对本地路径：`"/绝对/路径.png"`，或 `{ kind: "local_path", path }`；
- 本次对话产出的文件：`"conversation:/相对/路径.png"`，或 `{ kind: "generated_asset", assetId }`。

横排容器只给图片高度，或纵排容器只给图片宽度时，可读取原图尺寸的位图按裁剪后比例申请主轴空间。显式零、弹性分配与容器压缩仍以实际分配为准。Brush 依赖布局尺寸，须先分配空间。

需要网络图片时，先用现有网络或 Shell 能力下载为本地文件。默认推荐写入当前 conversation
工作目录：Shell 省略 `cwd`，以 `assets/...` 等相对 OS 路径写入并传
`requires_write_access: true`，随后通过 `conversation:/assets/...` 引用。用户指定其他落点，
或当前任务已有其他目录的写入权限时，可以使用对应真实路径；显式 `cwd` 和
`requires_write_access` 本身不扩大权限。其他位置已有且允许读取的文件也可作为绝对本地来源。
不要在 deck.js 中使用 HTTP(S) URL；`external_url` 形式只为兼容常见模型输入而被识别，
编译时会明确要求先下载。

Workspace 虚拟路径不是图片二进制地址。不要捏造 locator；图片首次成功编译时会自动复制为 presentation-owned 受控资产，之后不依赖原文件。所以换图要换一个新文件名再改引用：覆盖同一路径的文件，文稿里仍是第一次接管的那张。

**图片来源与预处理**：图片可以来自 `generate_image` 工具的产出、用户提供的素材，或用命令行处理后的结果。只用一张图的局部、调整取景时，直接在 Image 上写 `crop` / `focus`，不要另存裁过的图：原图保留在文稿里，导出 PPTX 后仍是 PowerPoint 里可以再调的裁剪。缩放、导出特定尺寸、转格式、去背这类改变像素的处理，才在写 deck.js 之前用命令行完成，再引用处理后的产物。量白边、照片去背、拓片和书法转透明、磨砂卡背后的模糊、透视、纸纹和颗粒、书法标题字、生成宫格切图用内置的 `linnya image`，见 [`cli.md`](./cli.md#素材处理linnya-image)。macOS 自带 `sips`；处理前用 `sips -g pixelWidth -g pixelHeight` 读取原始尺寸，不要凭猜测传参。产生新文件的命令遵循上面的 conversation 落盘合同，并用产物的真实 locator 引用它。

**图片视觉字段**：

- `fitMode`：`"cover"` 铺满并裁掉溢出（构图优先）、`"contain"` 完整放下（可能留边）；`"crop"` 是 cover 的旧写法。
- `crop`：`{ top, right, bottom, left }`，从原图这一边裁掉的比例（0–1），省略的边不裁。先裁剪，再按 `fitMode` 放进盒子；cover 时剩下的区域比盒子宽或高，还会再裁掉溢出。
- `focus`：`{ x, y }`，原图上的点（0–1，左上为 0,0）。cover 裁溢出时取景窗尽量以它为中心，到边就停；用户在编辑器里改盒子尺寸后仍围绕它取景。只想让人脸、器物主体不被裁掉时，写 `focus` 就够了，不必算 `crop`。
- 比例按原图量：先看图确定主体位置；看不到像素时用读到的像素尺寸换算，不要凭猜测。裁剪后剩下的部分仍要够清晰，质量检查按裁剪后的像素计算清晰度。例如取器物内底铭文做特写：`createImage({ src, fitMode: "cover", crop: { top: 0.55, left: 0.3, right: 0.3 }, focus: { x: 0.5, y: 0.75 } })`。用户在编辑器里换图会清掉原来的 `crop` / `focus`。
- `maskShape`：图片的轮廓。`"circle"`（椭圆，适合人像），或与 Shape `geometry`（§7）完全相同的写法：preset 名、`polygon`、`path` 都可以，同样必须写在 config 参数里。遮罩套在图片实际显示的画面上：`contain` 留边时只裁画面本身；导出 PPTX 后仍是 PowerPoint 里的形状裁剪。
- `softEdge`：柔化边缘半径，单位 pt，取值 0–100。照片放进深色页时，若边缘和底色之间有接缝，可在 `createImage` 的 config 里写 `softEdge: 12`。取景后沿画面四边向内渐隐，有 `maskShape` 时沿遮罩轮廓渐隐。底色会透出来，半径过大会淡掉细节。省略或写 0 保留硬边，导出后可在 PowerPoint 的图片效果里调整或移除。
- `transparency`：0–1，把图片压成背景层。
- `adjust`：调色，`{ grayscale?, duotone?: [暗部色, 亮部色], brightness?, contrast? }`。`grayscale: true` 去色；`duotone` 按亮度把图映射到两色之间（例如 `["#12233F", "#E9DCC0"]`），常用于统一一组来源不同的照片，或把照片退成单色调背景，与 `grayscale` 只写一个；`brightness` 为 -1–1，`contrast` 为 -1 到小于 1，0 不变，0.2 已经很明显。先亮度对比、后着色。预览与 PowerPoint 一致，导出后仍是 PowerPoint 里可改、可去掉的图片颜色与校正，所以统一调色直接写 `adjust`，不要用命令行另存调过色的图。主体的真实颜色本身是信息时（文物、产品、食物、标本、建筑材料）不要给它调色，青铜锈色、瓷器釉色这类颜色就是要讲的内容；调色用在氛围图、背景图和人物现场照上。
- `shadow`：`{ color, blur, angle, distance, opacity }`。`angle` 是度，0° 向右、顺时针增大（90° 向下），默认 45°；`blur` / `distance` 是 pt，默认 0；`opacity` 默认 0.3。投影跟着轮廓走：有 `maskShape` 时跟着遮罩，去背的透明 PNG 跟着主体边缘，不是一个矩形影子。
- 还有 `rotate`、`flipH`、`flipV`、`rounding`、`alt`。

中式窗洞、扇面这类轮廓没有现成名称，用 `path` 写；拱门、海棠窗、扇面、水滴的现成几何与投影写法见 [`media-and-paint.js`](./examples/media-and-paint.js) 第 2 页。`path` 会被拉伸到盒子，要保持圆弧不扁，就让 viewBox 的宽高比等于盒子的宽高比。同一份几何也可以给 Shape 的 `geometry`，做成描边窗框或色块。

拉伸变形会被诊断为质量问题：盒子宽高比与原图差异过大时应改盒子尺寸或改用 cover，不要靠拉伸填满。

背景图仍是需要 `.add(...)` 的 Image 节点；要铺满页面时使用 absolute 尺寸并先于前景内容添加。页面级背景图也可以写成 `createSlide({ background: { image: "…" } })`。在照片上放文字时，先加一层半透明渐变遮罩再放文字，否则对比度会不达标。

### 8.1 SVG Graphic

`createSvgGraphic()` 用于复杂、整体编辑即可接受的矢量示意图。不要用它替代标题、正文、Chart、Table、照片或几个简单可编辑 Shape，也不要把整页内容压进一个 SVG。

创作 source 有三种正式形式：

- inline：直接传自包含的 `<svg>…</svg>` 字符串，或 `{ kind: "inline_svg", svg }`；
- 本地文件：`{ kind: "local_path", path: "/绝对/路径.svg" }`；
- 当前对话文件：`{ kind: "conversation_file", locator: "conversation:/相对/路径.svg" }`。

元素必须提供非空 `altText`，或声明 `decorative: true`，不能同时写。`fit` 只支持
`"contain"`（默认，保留 viewBox 比例）和 `"stretch"`；`opacity` 为 0–1，`rotate`
为有限角度。尺寸和布局使用其他叶子节点相同的 `width/height`、Flex 或 absolute 字段。

公开 SVG 是严格的无文字子集：可使用基础几何、path、局部 gradient、marker 与有限的
translate/scale/rotate；必须有从零开始、宽高为正的 `viewBox`。不要写 `text/tspan`、CSS、script、事件、外部引用、嵌入图片、filter、mask、clipPath、animation、`use/symbol`
或任意未知元素/属性；这些输入会明确失败，不会降级成 PNG。diagram 标签、标题和关键数字使用单独的
Text，并在添加 SVG 之后挂载以形成覆盖层。

inline 的最小结构是：`createSvgGraphic({ source: '<svg viewBox="0 0 100 50">…</svg>', width: 6, height: 3, altText: '流程关系示意图' })`。精确 source 联合、工厂签名与字段以生成的 `.d.ts` 为准。

完整可执行写法见 [`svg-graphic.js`](./examples/svg-graphic.js)：共享颜色常量同时生成 SVG 与 theme，
给页面声明文稿内唯一的 `slideKey`，给每幅图的 Frame 声明页内唯一的 `editKey`。
例如同页并排两幅图，两个 Frame 可分别用 `beforeDiagram` 和 `afterDiagram`。用函数复用一幅图的画法时，将不同的 key 传进函数。
每个 Frame 先添加 SVG，再添加原生 Text 标签，便于识别承载关系和整体移动。
采用同一创作约定：Frame 与 SVG 外框同尺寸，viewBox 宽高取英寸尺寸 × 100，
例如 9 × 3.6 英寸对应 900 × 360。这样没有 contain 留白，标签位置与尺寸用 SVG 坐标除以 100，
并相对该 Frame 定位；字号仍为 pt。根 SVG 只声明 viewBox，避免 width/height/preserveAspectRatio
引入第二层缩放或裁剪。这是推荐写法，不是新增准入限制。
Frame 支持整体移动、删除，Text 仍独立编辑；单独缩放 SVG 不会带动同级 Text，改尺寸时需同步更新标签。
带标签的组合保持不旋转；`rotate` 只让 SVG 绕外框中心旋转，Text 没有公开 rotate 字段。
当前没有 `labels`、标签自动对位或 SVG 内文字抽取 API，不能把这些字段写进 source。
inspect 将同一可识别 Frame 内、较低层且完整包住 Text 的未旋转 SVG 视为承载关系；
标签互相遮挡、跨 Frame 覆盖、反向层叠和部分覆盖仍按现有重叠规则检查，需结合 render 复核。

### 8.2 Brush Artwork

`createBrushArtwork()` 把受控声明式绘制生成为普通图片资产，适合手绘插画、笔触、纸面边框、水彩、
粉彩和炭笔质感。它不参与布局，也不替代照片、SVG、Chart、Shape 或 Text。

作者输入由 `seed + backgroundColor + quality? + layers` 组成。每个 layer 有非空 `marks`，并声明至少
一种 `stroke`、`fill` 或 `hatch`；可选 `field` 让笔触随内置流场弯曲。进入下一 layer 前运行时会清空
上一层的绘制状态，因此每层必须自包含。

| 能力 | 可用值 / 字段 |
| --- | --- |
| brush | `pen`、`rotring`、`2B`、`HB`、`2H`、`cpencil`、`pastel`、`crayon`、`charcoal`、`spray`、`marker` |
| field | `hand`、`curved`、`zigzag`、`waves`、`seabed`、`spiral`、`columns` |
| fill | `watercolor`（bleed/texture）、`wash`（快速平涂）、`mass`（多层手工铺色） |
| mark | `line`、`spline`、`arc`、`rect`、`ellipse`、`polygon`、`flowLine` |

几何使用元素自身的 0–100 局部坐标；横纵坐标分别随最终 Image 盒缩放，stroke weight、hatch spacing、
arc radius 和 flowLine length 按元素短边百分比解释。需要重复花瓣、树叶或波纹时，用普通 deck.js 循环
构造 marks 数组，不要寻找 recipe，也不要把循环或 JavaScript 字符串写进 Brush 输入。对象 mark 存入变量
数组时，JavaScript 会把 `type: "ellipse"` 这类字面量放宽为 `string`；应像示例一样用 JSDoc 标明该数组的
具体 mark 形状，或直接在 layer 的 `marks` 中写对象字面量，不要用 TypeScript `as` 断言。`arc` 的角度以度计，
0° 朝右、逆时针增大（90° 朝上），`startAngle: 0, endAngle: 180` 是上半圆。`watercolor` 默认叠一层散点色斑
（`scatter`），它从轮廓上抽少数几个顶点连成多边形再晕开：圆、椭圆这类凸形色斑效果自然；山脊、海岸、波浪带
这类凹形轮廓会在凹口外漏出淡色三角，要写 `scatter: false`。精确字段、范围、
联合类型和默认值以生成的 [`layoutPrimitives.d.ts`](./layoutPrimitives.d.ts) 为准；完整可执行写法见
[`brush-artwork.js`](./examples/brush-artwork.js)。

`backgroundColor` 和所有颜色必须写成 `#RRGGBB`；`seed` 是 0–4294967295 的整数；`quality` 可选
`draft | standard | high`，省略时为 `standard`。像素尺寸由最终元素盒与 quality 派生，不要写
`widthPx/heightPx`、Brush 版本、raw p5 命令、自定义笔刷或自定义 field。

当前 Brush 上游不支持透明输出，因此 `backgroundColor` 是必填事实，产物始终不透明。它应覆盖完整目标
区域，或与下方容器/页面的纯色底完全一致；不要把它叠在照片、渐变、纹理或需要透出下层的区域上，也不要
尝试用白底抠图、色键或亮度转透明。需要真正透明的装饰时，使用 Shape 或受控 SVG。

## 9. Chart

`scatter` 按类目等距画点。横轴写 1、10、30 时，三个标签之间仍是相同间距。原生导出保留所有系列和可编辑数据，PowerPoint 图表类型显示为带圆点、无连线的折线图。需要按实际数值间距展示 X 轴时，当前合同不支持这种 XY 图。

可用 `createChart(preset)` 选择图表基线，或直接声明 `chartType`；preset 见生成的 [`chart-presets.md`](./chart-presets.md)。正式数据结构仍是 `categories: (string|number|boolean)[]` 与 `series: [{ name, values, labels? }]`，数值必须有限并与 categories 等长；可选 labels 必须与 categories 一致，不是另一套 X 轴。精确类型见 [`layoutPrimitives.d.ts`](./layoutPrimitives.d.ts)。

| 位置 | 正式字段 | 含义与边界 |
|---|---|---|
| Chart | `chartType` | bar、line、pie、doughnut、scatter、area、radar、combo；bar 默认纵向，横向用 horizontal-bar / stacked-bar preset |
| Chart | `categoryAxis: { title?, visible?, labelRotation? }` | 类目轴标题、显隐和 -90～90 度标签旋转；仅柱/线/面积/combo |
| Chart | `valueAxis` / `secondaryValueAxis` | `{ title?, visible?, min?, max?, majorUnit?, numberFormat?, showGridlines? }`；min < max，主刻度间隔 > 0 |
| Chart | `stacking` | none / stacked / percent；仅柱/条，不与 combo 混用；percent 的刻度以 0～1 为单位，不另设 min/max |
| Chart | `showDataLabels` / `dataLabelFormat` | 全局标签显隐、数字格式；系列可覆盖，格式不会改变底层数据 |
| Chart | `dataLabelContent` | value / percentage / category；后两者仅饼/环，percentage 按该系列合计计算占比 |
| Chart | `dataLabelPosition` | inside / outside / center；柱和饼环为内部/外部/内部居中，折线为点下/点上/点中心；本轮不扩展雷达/散点的标签内容和位置；环图不支持 outside，堆叠柱不支持 outside |
| Chart | `legendPosition` | top / bottom / left / right / none |
| series | `chartType` / `axis` | combo 每个系列必须显式指定 bar / line / area；axis 默认为 primary，secondary 必须同时声明 secondaryValueAxis，至少保留一个 primary 系列 |
| series | `color` / `pointColors` | 基色覆盖 theme（散点暂不支持）；pointColors 仅柱/饼/环，与 values 等长，null 继承基色/调色板 |
| series | `lineWidth` / `lineDash` / `marker` | 仅折线；宽度为正数 pt，solid / dash / dot，none / circle / square / diamond / triangle |
| series | `showDataLabels` / `dataLabelFormat` | 只标重点系列或按系列单位格式化；本轮不支持雷达/散点的逐系列标签覆盖 |
| chartStyle | `fontFamily`、`axisLabelFontSize`、`categoryAxisLabelFontSize`、`valueAxisLabelFontSize`、`dataLabelFontSize`、`legendFontSize` | 字号均为正数 pt，单轴字号覆盖共同字号；不随图表框自动放大 |
| chartStyle | `axisLabelColor`、`categoryAxisLabelColor`、`valueAxisLabelColor`、`dataLabelColor`、`legendColor`、`gridlineColor` | 单轴颜色覆盖共同颜色；gridlineColor 设置现有网格线颜色，显隐由轴配置决定 |
| chartStyle | `plotBackgroundColor` / `seriesLineWidth` | 绘图区底色、折线默认 pt 宽度，系列线宽优先 |

数字格式支持 `General`、`0`、`000`、`#,##0.0`、`0.0%`、`0.0"亿元"` 等简单写法，最多 20 位小数；单位文字用双引号，货币前缀可用 `$` / `¥` / `￥` / `€` / `£`。`0.2 + 0% → 20%`；`20 + 0"%" → 20%`；饼/环的 percentage 则先算占比再格式化。日期、科学计数、条件分段格式不支持。百分比堆叠只规范化柱高，标签仍是原始数值。

组合图是原生 PPT 图表，柱为纵向，不使用横向/堆叠 preset。目标线可作为同轴的常数 line 系列（显式填 values），用虚线区分；不要虚构 markLine。实际/预测可用独立系列样式区分，当前 values 不支持 null 缺测点，不用 0 冒充缺失。

图表配色由 `compose().theme.chart.palette` 按系列顺序取用，饼/环按扇区取用；`series.color` 是局部覆盖，`pointColors` 优先。只写需要改变的字段。轴、标签与样式语义贯通预览和原生 PPTX，但两套引擎不保证像素一致；用户可在导出界面选择图表转图片。

原子示例见 [`chart-controls.js`](./examples/chart-controls.js)：双轴营收/利润率与目标线、百分比堆叠、环图占比。它不是整页模板，也不负责自动布局。`chartData`、`datasets`、`xLabels`、`xAxisLabels` 只用于维护旧 source；新代码只写顶层 categories/series，不写 `series.data`、`chartOptions`、`echartsOption` 或其他底层库参数。

图表用于表达比较、趋势、构成、关系或分布，不用于装饰。图表标题、关键结论和数据来源应由相邻 Text 节点承担，不把整段解释塞进图内。

## 10. Table

Table 的正式结构是顶层 `headers + rows`。每一格既可以是字符串、数字、布尔，也可以是 TableCell 对象：`{ text, style?, fill?, colspan?, rowspan? }`，其中 `style` 接受 run 同族的排版字段。`colspan/rowspan` 必须是正整数，跨行后的下一行只写尚未被占用的单元格。需要统一设置表格边框时，在表格顶层写 `{ color, width }`：

```typescript
createTable({
  headers: ['指标', '结果'],
  rows: [['收入', '增长']],
  border: { color: '#CBD5E1', width: 0.75 },
})
```

`width` 单位为 pt；当前语义是整张表的外框和内部网格线，前端预览与 PPTX 导出使用同一描边事实。不开放逐单元格边框、`tableOptions`、`colW` 或 `rowH`，也不把底层 PptxGenJS/ECharts 参数泄漏到 deck.js。用逐格 `fill` 与 `style` 表达表头、强调列和结论行，比在表格外另加色块更可靠。不写 `fill` 时，正文用表格所在页的底色（页底是图片或渐变时用主题 `colors.background`），表头用主题 `accent1` 往这层底色里淡淡染一层；没写字色的格子按自己的底色自动用主题文字色、深灰或白色里看得清的一种，深色 `fill` 不必再配反白字。强调表头、强调列和结论行仍逐格写 `fill` 与 `style`（做法见 [`design.md`](./design.md) 高频问题第 8 条）。

单元格的 `style.align` 控制水平对齐，默认靠左。`style.valign` 控制垂直对齐，默认居中。表头和正文都可以用 `style.underline` 给文字加下划线。合并单元格按合并后的完整区域对齐。

列宽和单元格内边距用 `columnWidths` 与 `cellPadding` 指定：

```typescript
createTable({
  width: 6,
  headers: ['公元', '窑业', '说明'],
  rows: [['960', '定窑', '北宋立国，定窑进入盛期']],
  columnWidths: [1, 1, 4],        // 相对比例，个数等于列数
  cellPadding: { x: 0.12, y: 0.04 }, // 英寸；一个数表示四边相同
})
```

- `columnWidths` 是相对比例，只决定表格宽度怎样分给各列；比例之和等于表格宽度（英寸）时就是逐列英寸，表格变宽变窄时按比例跟着变。个数必须等于列数，合并单元格按它占据的列计；每个数都要大于 0。不写时按内容自动分配。窄列给小比例、长说明列给大比例，避免短列被撑宽、长列被挤成单字断行。
- `cellPadding` 单位英寸，取值 0–0.5：`x` 是左右，`y` 是上下，省略的一侧按表格密度自动取 0.03–0.05。列与列的文字贴得太近时加大 `x`（0.1–0.15 常用）；`y` 会直接加高每一行。表格被压缩时，内边距与字号按同一比例缩小。

`tableData/body/data` 只用于兼容旧 source。原始 `tableOptions`、`colW`、`rowH` 不是 deck.js 正式语法；行高由表格布局链计算，列宽只能经 `columnWidths` 指定，不能借 PptxGenJS 参数绕过。

表格 `width/height` 与其他布局节点相同，以英寸或百分比表达（不要与 `border.width` 的 pt 混淆）。正文较长时优先给定宽度、省略高度，让布局根据换行和合并单元格计算固有高度。显式高度或 `flex` 可以控制分配空间；空间不足时会压缩格线，应按 inspect 和截图调整布局，不能假定自动排版一定不溢出。

表格适合需要精确读取数值或分类对照的内容；若核心结论是趋势或差异，优先使用图表并保留必要数据标签。

## 11. 主题、设计系统与局部覆盖

`compose()` 的 `theme` 是整份 deck 视觉系统的**唯一落点**，结构为 `{ colors?, fonts?, chart? }`：

- `colors`：字符串键值对，常用键为 `accent1`、`accent2`、`accent3`、`background`、`text`、`muted`；
- `fonts`：`{ major, minor }`，**两者必须同时提供**，只给一个会报错；
- `chart`：`{ palette: [...] }`，见 §9；
- `reading`：阅读方式，`'present' | 'mixed' | 'read'`，缺省 `mixed`。只决定 inspect 的字号下限，不影响渲染和导出；取值依据见 [`design.md`](./design.md#先定视觉系统再写页面)。

`theme.logo` 当前虽可能被旧 parser 接受，但没有进入预览/PPTX 的稳定渲染消费链，因此不是公开视觉能力。Logo 请作为真实 Image 节点放进需要的页面；不要写一个不会显示的 theme 字段。

`DECK_DESIGN` 是把已有 deck 的 theme 回注到 sandbox 的结果，供后续编辑读取 `palette.accent1/accent2/accent3/background/text/muted` 与 `fonts.major/minor`，避免跨页漂移。新建文稿必须先从内容和受众确定 source 常量，再把同一组值写进 `compose({ theme })`；后续编辑优先读取 `DECK_DESIGN`，缺失项才从现有 source 判断。不要假设 `DECK_DESIGN` 在新建空文稿时已经有值。

页面与节点属性用于局部覆盖。`ppt_plan.visualDirection` 只审批整稿的设计理念、构图节奏和唯一记忆点；具体颜色、字体、图表调色板、留白和组件样式仍属于最终 deck.js，并在批准后落实到 `compose({ theme })` 与各节点。不要把已删除的 `styleDecision` 当成计划或 authoring 字段。

## 12. 编辑与诊断

- 用 `grep` 定位页面变量、标题、数据或 marker，再用 `read_file` 读取足够上下文。
- 精确小改使用 `edit_file`；调整页面结构或多处共享 token 时整体重写更清楚。
- 写入失败按可见错误消息修复；不要按内部数字错误码分支。看到 `Type 'string' is not assignable to type '"linear" | …'` 这类消息时，先回到 §2 检查是不是把含字面量字段的对象写成了属性赋值。
- 写入成功后先处理 observation 中带 code、line、message 的 document diagnostics，再运行整份 deck 的 inspect。
- 当字段不确定时读 `.d.ts`；当结构不确定时读最接近的 example；当审美取舍不确定时读 `design.md`。


### 容易混淆的尺寸和方向约定

- `flex: N`（正数）表示 grow=N、shrink=1、basis=0。无 flex 的显式主轴宽高不被兄弟节点压缩；`minWidth/minHeight` 用于约束弹性节点。
- Text 默认左右各 0.1 英寸、上下各 0.05 英寸内边距。自动宽度包含内边距，正文可用宽度须扣除左右内边距。要让文字边缘与线、图、表对齐时，把文本框向外扩这些量（x 减 0.1、y 减 0.05、宽加 0.2）。
- 线性渐变优先使用 `direction`，例如 `to-bottom` 表示向下；与 `angle` 二选一。角度为 0° →、90° ↓、180° ←、270° ↑，顺时针，**不是 CSS 角度**。斜向例子 `angle: 30` 从右方向下旋转；非正方形会按 OOXML scaled 语义进一步受宽高比缩放。
- 每页必须在顶层显式调用一次 `createSlide()`，按源码顺序传入 compose。不要在 helper、循环或条件中创建页；分页读取、搜索和源码定位依赖每页对应的源码行区间。helper 可复用页内节点。

Shape/Image 可声明 `role: "background" | "decoration"` 表达构图意图，并用 `bleed` 指定允许越出画布的英寸数。角色不改变图片 `decorative` 的无障碍语义。Text 的辅助信息可用 `role: "footnote" | "source" | "page-number"`，避免占用正文的字体层级统计；图注和图上标签用 `role: "caption" | "label"`。铺在照片上的巨型序号、淡化水印字这类不供阅读的装饰字用 `role: "decoration"`：可以与照片、标题叠放，不计入字体层级、字体族与对比度检查；有意贴边出血时同样用 `bleed` 写允许越出的英寸数。inspect 按角色取字号下限：脚注、来源、页码最低，图注、标签其次，装饰字与不写角色都按正文。

### 页面身份规则

每页必须由顶层 `createSlide()` 创建。不能放进函数、循环或条件分支中，也不能用 helper 动态产页。页级源码切片仍由源码行区间定位；前端编辑身份则来自显式 `slideKey`，两者不能混用。检测到嵌套调用时会直接报告“非顶层 createSlide()”；请把页面创建移到顶层，helper 只负责创建页内元素。
