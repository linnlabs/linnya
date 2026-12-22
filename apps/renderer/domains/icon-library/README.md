# 图标库与实体头像（Renderer）

`domains/icon-library` 拥有实体头像组件 `EntityAvatar`（按图标编号绘制）与 `EntityGlyphAvatar`（由图标组件提供外观的内置实体，固定灰底）、选图标浮层 `EntityIconPicker`、内置头像图形的按需加载，以及用户图标库列表、导入、重命名、移除与内容批量读取缓存。它不了解 Agent、项目等具体业务语义，只消费 `@app/schemas/custom-agents`、`@app/schemas/agent-icons`、`@app/schemas/icon-library` 与 `@app/schemas/icon-library-requests` 合同。

## 结构与职责

- `definitions/agentIconGlyphs.ts`：内置头像路径表，与 `@app/schemas/agent-icons` 一一对应。**禁止**在顶层入口静态导入，仅由 `orchestration/loadAgentIconGlyphs.ts` 动态按需加载，避免进入首屏 bundle。
- `definitions/iconLibraryMessageCatalog.ts`：图标库与选图标浮层中英文文案表，按需注册。
- `adapters/iconLibraryClient.ts`：经 `window.electronAPI.iconLibrary` 调用 preload，并在边界执行 Zod schema parse。
- `functions/`：纯业务规则——头像几何计算（`entityAvatarGeometry`）、内置图标平铺顺序与搜索（`iconSearch`）、按用户可见字数截断与导入文件名规范化（`iconTextGraphemes`）、导入/操作失败码说明（`iconImportErrors`）。
- `orchestration/iconLibraryContentCache.ts`：同一帧内的 `icon-library:read` 请求通过 `@linnya/renderer-ui` 的 `createFrameBatch` 合并为一次批量调用（每批不超过合同上限 50 个编号），随 `icon-library:changed` 推送失效重读；已从库中移除但仍被引用的图标照常返回内容显示。
- `orchestration/useIconLibraryCollection.ts`：“我的图标”列表刷新、多文件导入（只传原始字节，绝不在界面解析 SVG/图片）、原位重命名、静默移除与推送同步。
- `styles/tokens/avatar-colors.css`：八种实体头像内容色 token（`teal`、`blue`、`violet`、`rose`、`orange`、`amber`、`olive`、`gray`），覆盖浅色/月白与深色主题（深色底为前景 16% 透明度）。属于 domain 内容色板，不进入全局 UI 语义色。
- `ui/`：`EntityAvatar`、`EntityGlyphAvatar`、`EntityIconPicker`（经 `defineAsyncComponent` 懒导出，不进首屏）、`EntityIconBuiltinGrid`、`EntityIconCustomGrid`、`EntityIconTextTab`。
