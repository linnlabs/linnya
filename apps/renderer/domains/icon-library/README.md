# 图标与实体头像（Renderer）

`domains/icon-library` 拥有实体头像组件 `EntityAvatar`（按内置图标编号或一两个字绘制）与 `EntityGlyphAvatar`（由图标组件提供外观的内置实体，固定灰底）、选图标浮层 `EntityIconPicker`，以及内置头像图形的按需加载。它不了解 Agent、项目等具体业务语义，只消费 `@app/schemas/custom-agents` 与 `@app/schemas/agent-icons` 合同。

## 结构与职责

- `definitions/agentIconGlyphs.ts`：内置头像路径表，与 `@app/schemas/agent-icons` 一一对应。**禁止**在顶层入口静态导入，仅由 `orchestration/loadAgentIconGlyphs.ts` 动态按需加载，避免进入首屏 bundle。
- `definitions/iconLibraryMessageCatalog.ts`：选图标浮层中英文文案表，按需注册。
- `functions/`：纯业务规则——头像几何计算（`entityAvatarGeometry`）、内置图标平铺顺序与搜索（`iconSearch`）、按用户可见字数截断（`iconTextGraphemes`）。
- `styles/tokens/avatar-colors.css`：八种实体头像内容色 token（`teal`、`blue`、`violet`、`rose`、`orange`、`amber`、`olive`、`gray`），覆盖浅色/月白与深色主题（深色底为前景 16% 透明度）。属于 domain 内容色板，不进入全局 UI 语义色。
- `ui/`：`EntityAvatar`、`EntityGlyphAvatar`、`EntityIconPicker`（经 `defineAsyncComponent` 懒导出，不进首屏；只有“图标”和“文字”两页）、`EntityIconBuiltinGrid`、`EntityIconTextTab`。
