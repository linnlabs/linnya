# `parser-wasm`

`parser-wasm` 是 Linnya Renderer 与后端 Markdown 导入使用的 Markdown
WebAssembly 解析 package。Rust 源码与 workspace
package 清单是受跟踪真源；`pkg/`、`pkg-node/` 和 `target/`
都是可再生构建产物，不进入 Git。

## 边界

- `src/` 拥有解析规则、流式状态与输出模型；
- 根 `package.json` 只声明稳定的 workspace 身份、Web 入口和构建命令；
- `pkg/` 是 Renderer 使用的 Web ESM/WASM 产物；
- `pkg-node/` 是 Node 侧测试、benchmark 与打包流程使用的产物；
- 上层应用不得直接维护另一份生成包清单，也不得要求依赖安装前先存在生成目录。

Node adapter 从 Host 冻结的资源根加载唯一 `packages/parser-wasm/pkg-node` 入口。
正式包把该目录解包到 `app.asar.unpacked`，使独立 Node 可以加载 wrapper 和 WASM；
不根据 App Server 的用户数据 cwd 查找源码，不回退到旧目录名或 Web wrapper。

首次依赖安装只需要受跟踪的 workspace package 清单。运行 Renderer、测试 Node
adapter 或生成安装包前，再通过根命令构建两个目标：

```bash
pnpm install --frozen-lockfile
pnpm run build:wasm
```

构建需要 Rust、`wasm32-unknown-unknown` target 和
`wasm-pack`。`pnpm run dev:electron` 与正式打包入口会主动执行
`build:wasm`，不存在读取旧产物的 fallback。

## 围栏与缩进代码合同

StreamingParser 与 blocks API 共用同一份 Rust 块级解析实现。围栏规则依据
[CommonMark 4.5](https://spec.commonmark.org/0.31.2/#fenced-code-blocks)：至少三个连续反引号或
tilde，相对当前激活容器最多三个前导空格；closing fence 必须同字符、长度不短于 opener，尾部只能是空格或 tab。
反引号 opener 的 info string 不能含反引号；language 取 info string 的首个词，不会猜测或删除正文中的语言名称。

解析器按 CommonMark §2.2 / §5.1 / §5.2 追踪当前激活的列表项（有序/无序/任务项，任意嵌套深度）与引用容器（含引用套列表、列表套引用）前缀：
- 围栏正文先剥离所在容器前缀，再按 opener 相对缩进剥离最多相应列数（tab 按四列停靠点展开，仅拆开跨边界的 tab），保留代码自身的缩进、字面 tab、空行与空代码块；CRLF 规范化为 LF。
- 未闭合围栏在流式过程中继续累积正文；遇到缩进不足以延续所在列表项的非空行或引用结束时按容器边界闭合，文件结束时也输出真实 `CodeBlock`。
- 对外仍保持平铺的 `BlockEvent` 结构（`ListItemBlock` 携带 `list_level` 与 `attrs.start/marker/separatorBefore`，`CodeBlock` 为独立块），导出后再读入保持编号、层级与正文稳定。

四格缩进代码块（CommonMark §4.4）在非段落续行、非紧跟无空行列表/引用文本行时识别为无语言 `CodeBlock`：
相对当前激活容器缩进至少 4 列（或 1 个 tab）起块，逐行剥离容器前缀与 4 列缩进，保留中间空行并丢弃尾部空行；
不能中断普通段落。为避免误伤硬盘上既有文件或 Agent 输出的中文首行缩进散文（常用四个半角空格或全角空格 `　　` 开头），
当四格缩进块的第一行首个非空白字符是中日韩文字或全角/中文标点时，按普通段落解析（顶层保留行首空白，列表等容器内的续段在剥离容器缩进后不留多余空白）；其余（ASCII 代码等）仍按 `CodeBlock` 解析。
编辑器写出端对含行首空白的段落使用数字字符引用（`&#x20;` / `&#x09;`）保护首个空白，确保任意行首空格、Tab 与块起始符组合写出再读均保持 `BaseBlock` 与原文不变。
在平铺文档模型中，带 4+ 前导空格的独立列表项（如 `    - 项`）仍优先按 `ListItemBlock` 解析，以保证深层列表单块修订与写出再读稳定；
普通嵌套引用（如 `> > 内层`、`>> 两层`）只剥离最外层 `>`、保留内层 `>` 原文以避免写出丢层级，而嵌套引用内的围栏/缩进代码块仍按完整容器栈剥离全部外层 `>` 前缀。

块事件采用编辑器文本合同：结尾至多去掉一个行分隔 LF，导出时由 serializer 补回；
不能使用 trim，也不能把代码中的 Markdown、HTML comment 或 citation 解释为文档结构。
围栏拼写和附加 info 元数据不进入持久化 schema，承诺 canonical 内容等价，不承诺源码逐字复原。
任意 chunk 切分边界下产出相同的事件序列；此规则仍不代表整个解析器通过完整 CommonMark conformance。

## 行内样式合同

[`src/inline.rs`](./src/inline.rs) 拥有行内事件到
[`ContentFragment`](./src/model.rs) 的投影。解析事件保留完整嵌套栈；片段的
`marks` 表达当前生效的样式集合，按类型与完整属性去重，保持首次出现的顺序。
合法的同型嵌套 emphasis / strong / strikethrough 不生成重复 mark，内层结束也不结束外层样式。
文本、行内代码、软换行、硬换行、行内公式与保留为文本的 HTML 片段共享该投影；表格单元格复用同一行内解析入口。行内代码在继承外层已打开的链接、粗体、斜体、删除线等 mark 后附加 `code`。
公式的 marks 必须沿 Renderer 投影、物化和 Backend 导入保留，不能因公式是原子节点而清空。

这里只生成格式语义，不依赖文档身份或持久化 schema。消费方仍执行自己的严格 schema
校验，不通过接受重复 marks 或删除未知属性修复文档。Node 与 Web 构建使用同一 Rust 实现。

修改行内规则后，从仓库根运行 `cargo test --manifest-path packages/parser-wasm/Cargo.toml --locked`，
再执行 `pnpm run build:wasm`。真实后端导入回归见
[`importMarkdownStrongEmphasis.test.ts`](../../src/domains/markdown/features/normalization/__tests__/importMarkdownStrongEmphasis.test.ts)，
通过 `pnpm exec vitest run src/domains/markdown/features/normalization` 验证其导入、块规划与存储 schema 合同。

### 中日韩文字与强调边界

正文、表格单元格、流式块与 HTML 输出通过 `inline_options` 共用
[`markdown-cjk-friendly`](https://github.com/tats-u/markdown-cjk-friendly) 的分隔符规则。
在中日韩文字与标点相邻处，星号可以包住带标点的文字、代码或链接，双波浪线能在「旧价：」后闭合。
词内下划线仍按原规则处理。解析器直接对原文配对，不插入空格或零宽字符。

正文片段还接受成对、无属性的 `strong`、`em`、`del` 行内标签，用于分隔符不能闭合的位置。
只把匹配的行内 HTML 事件转为对应的开闭样式事件；未配对、带属性的标签以及代码、图片说明里的标签保持原文。
换行只识别完整的 `br` 标签名（可带属性），自定义标签如 `brand`、`br-card` 不产生换行。

[共享用例表](./fixtures/cjk-emphasis.json) 只记录 `markdown`、可见 `text` 和 `ranges`。
每个范围用 `mark` 表示 `bold`、`italic` 或 `strike`，`start` 和 `end` 为可见文字中从零开始的 UTF-16 偏移，左闭右开。
重叠范围表示多种样式同时生效。该表放在解析包的测试夹具目录，工作区、画布与对话的测试可直接读取 JSON，
无需加载 WASM 或互相引入解析器实现。夹具不进入运行时导出或安装包。

### pulldown-cmark 版本与升级

crates.io 的 0.13.6 尚无 `ENABLE_CJK_FRIENDLY_EMPHASIS`。Cargo 固定到
[上游提交 92aeb745de81519b303f0bc9a6e30ccdf9912bd2](https://github.com/pulldown-cmark/pulldown-cmark/commit/92aeb745de81519b303f0bc9a6e30ccdf9912bd2)，
它属于 [PR #1059](https://github.com/pulldown-cmark/pulldown-cmark/pull/1059) 的提交历史，包含中文删除线闭合修复，
也保留 `foo~~bar:~~baz` 的字面写法。合并后的主线会把这段英文识别为删除线。
固定提交避免维护第三方源码副本。`pulldown-cmark` 和 `pulldown-cmark-escape` 均按
[MIT](https://github.com/pulldown-cmark/pulldown-cmark/blob/92aeb745de81519b303f0bc9a6e30ccdf9912bd2/LICENSE) 授权，
由[发布清单](../../scripts/release/definitions/sourceDependencyBom.ts) 补充署名。两端构建均传递 `--locked`，首次拉取需要访问 GitHub。

已知差异集中在转义星号紧挨另一颗星号，以及词内星号包住下划线强调的写法。
例如 `x*_body_*y` 中的外层星号也会参与配对，CommonMark 参考实现则保留这两颗星号。

0.14.0 发布后，将 [Cargo.toml](./Cargo.toml) 的 Git 来源和提交号换为 crates.io 版本，更新并提交
[Cargo.lock](./Cargo.lock)，确认两个 crate 都已切回注册表。核对许可证并更新发布清单来源，重新生成
[第三方许可清单](../../THIRD_PARTY_NOTICES.txt)。在干净检出中重跑上述 Rust、WASM 和导入测试，
重点核对双波浪线、英文边界和正文写出再读。若正式版仍有不兼容变化，保留已验证的官方提交并跟进上游。

## 发布状态

该 package 当前服务 Linnya
workspace，`private: true`，不单独发布 npm。

## 列表与表格来源属性

列表项按本行匹配到的最近父列表容器确定 `list_level` 与 `level`。标记及其后的空白决定子项要缩进到哪一列，编号从 9 变为 10 不增加嵌套层级。任务框属于正文。选段首项、独立块和旧修订没有可匹配的父项时，仍按前导缩进每两列一级读取，后续子项在此基础上逐层递增。块 API 与流式 API 共用[容器规则](./src/containers.rs)。

列表事件的 `attrs.start` 保存实际非负数字（包括 0），`attrs.marker` 保存 `-/*/+` 或有序 delimiter
`./)`。Node 和 Renderer 物化使用这份正式属性，不从去掉 marker 的正文推断。
表格事件的 `alignments` 是列对齐的事实源，物化为 cell `align`，导出仍保留冒号位置。
表格行按 GFM 规则先以未转义 `|` 切分单元格，再做行内解析：普通文字和行内代码中的 `\|` 都会还原为字面 `|`，行尾 `\|` 不作为外围边框删去，其余反斜杠转义原样留给行内解析器。

`attrs.separatorBefore` 记录当前列表项前是否有空行：`tight` 表示单换行，`loose` 表示空行。
Streaming core 保留已消费前缀的行间隔状态，因此 chunk 切分不会丢掉列表紧凑性。
这是现有扁平 ListItemBlock 的间隔事实，不新增任意多段落列表容器；无来源属性的旧文档不回填猜测。

## 图片与公式边界

独占段落的 Markdown 图片输出 `ImageBlock`，标签作为 caption；混排图片保留结构化 fragment 供消费端明确拒绝，不能丢弃。解析器只识别语法，来源权限与资产接管属于 Host。`image_math_tests.rs` 覆盖所有 UTF-8 切分边界；公式正文按 Unicode 字符累计，分隔符仍按 ASCII 判断。文字段首 `[` 的 canonical 输出由序列化器编码为 `&#91;`，避免与块公式起始符冲突。

## 工作区 HTML 分块

流式与一次性解析走同一 `StreamingParserCore`。`HtmlBlock` 的 `raw_content_fallback` 是原始范围，包含块内换行、行尾空格与引用和列表前缀，不含最后的行分隔符。`attrs.sourceStart` 是输入里的 UTF-16 起点，供全文引用投影使用，不进入正文存储。不要用字符串查找反推起点，代码示例里可能出现完全相同的文字。

起始标签由锁定版 pulldown-cmark 判定。第 1 类和第 3～5 类含终止符整行，第 6～7 类到空行或容器末尾，第 7 类不打断普通段落。块外第 2 类 `HtmlComment` 仍交给批注通道。额外接纳独占多行的属性标签，包括单独一行的 `>`。独立单行 `<br>` 仍表示段内换行。GFM 管道表单元格只收行内语法，HTML 表格的整段源码则由 HTML 块持有。
