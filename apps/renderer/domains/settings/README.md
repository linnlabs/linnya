# Settings Renderer Domain

Settings 是设置壳与 contribution registry，不是所有设置业务的统一 owner。

## 负责

- 设置弹窗、分组、导航、通用 Settings Kit 和本地化集成；
- 注册各 domain 提供的设置页面；
- 设置壳自身的外观与语言、“AI 功能”页的组装等稳定设置能力；“AI 功能”里各用途用哪个模型的规则归 `model-configuration`。
- “外部 Agent”页（`features/agent-skill-setup`）：复制让 Agent 自己装技能的提示词、给已核对目录的 Agent 一键安装，并写明信任边界。技能正文与覆盖规则在 `@app/schemas/agent-skill`，读写文件在 Electron Main，页面只显示状态和发起安装；命令侧见 [Linnya CLI §1.3](../../../linnya-cli/README.md)。

页面需要将标题和操作按钮放在同一行时，contribution 可声明 `headerMode: 'page'`，由公开 `SettingsPage` 的
`title` 与 `actions` 插槽绘制唯一页头。其余页面省略该字段，继续使用设置壳的标题；禁止业务 CSS 隐藏壳层标题。

## 页面与设置壳的约定

- **打开**：`useUIStore().openSettingsModal(tabId, entry)` 每次都是一次新请求，设置已经开着、用户已经翻到别的页时同样生效。`entry` 是交给页面的参数，壳层只转交、不解释，以 `entry` prop 传给页面组件；没有参数时不传。各 domain 自己导出打开函数（例如 `openModelAddition`），调用方不拼 tab id。打开时请求的页还不可用（`isAvailable` 为假）就先停在默认页，等它可用后切过去一次。
- **离开**：页面有未保存内容时用 `useSettingsPageLeaveCheck` 登记一个检查，返回 `true` 才离开。关闭按钮、Escape、点遮罩、切换设置页、别处请求换页都先经过它；确认框和文案归页面，壳层不认识具体业务。新增关闭或切页路径必须走 `SettingsModal.vue` 的 `leavePage`，否则会绕过检查。业务代码直接调用 `closeSettingsModal()` 不经过检查，只用于内容已经处理完的情况（例如保存成功后去别处）。
- **子页**：列表与编辑页共用壳层的滚动区。用 `useSettingsSubpageScroll` 让子页从顶部开始，返回时回到列表原来的位置。
- **分组**：顺序在 `definitions/settingsGroups.ts`：通用、模型、Agent、文档与插件、开发（仅开发模式）、关于。“模型”组每种模型一页，页面归 `model-configuration`；知识库检索页用 `isAvailable` 跟随知识库插件的启用状态。“Agent”组放用户自己的 Agent、Skill、网络搜索、命令权限和外部 Agent。中文界面统一写“Skill”，不写“技能”。

## 对话页的改动修订

「设置 → 对话 → 改动修订」保留在通知之前，自动标题移到「AI 功能」，与通知一样用 `SettingsSwitchRow`。`features/markdown-revision-settings` 沿用对话通知的分层。网关通过 Preload 读写并校验[设置合同](../../../../packages/schemas/src/markdown-revisions.ts)，编排处理加载、保存和回退，store 只持有当前模式和请求状态。读取失败时单独显示不可用，保存失败时还原之前的设置。

App Server 通过 `createProfileSettingsFile` 将设置保存在当前应用 profile 的 `config/markdown_revisions.json`，默认关闭，改动由用户确认。打开「自动接受所有 AI 的改动」后，从下一次 Agent 写入 Markdown 开始生效。编辑器没有整篇历史入口，说明文字因此只写“让 Agent 恢复”（Agent 用 `linnya restore`），接入[历史面板](../document-history/README.md)后再改。切换设置不扫描文档，不改变其他文档类型或安全确认。详见 [Markdown 提交规则](../../../../src/domains/markdown/README.md#pending-与-editor-提交)。

## 不负责

- 模型注册、模型目录、Provider connection 或用途绑定；这些属于 `model-configuration`；
- Knowledge Base、Editor、Conversation 等 domain 的内部业务规则；
- 为方便组装而直接读取或修改其他 domain store。

其他 domain 需要嵌入设置页时，只能从 `public.ts` 使用 Settings Kit 与本地化合同；Settings registry 则从该 domain 的 `index.ts` 注册公开 UI。禁止双方深层导入内部文件。模型配置的目录、开发规范和依赖图见 [`../model-configuration/README.md`](../model-configuration/README.md)。

开发态“内存诊断”由 `app/system/features/process-memory-observation` 拥有，只通过公开 contribution 合同注册到设置壳。录制会话在设置弹窗关闭后继续运行，Settings 不读取或修改其 store。

设置页通过 Vue async component 按 Tab 首次挂载加载，registry 注册本身不得提前导入全部页面。跨域页面仍由对应
domain 的公开入口提供异步组件，不能为了懒加载在 Settings 中深层导入对方 UI。全局 lifecycle 与状态查询保持正常启动，页面加载不承载其初始化副作用。
