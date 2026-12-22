# 图标库与实体头像（Renderer）

`domains/icon-library` 拥有实体头像组件 `EntityAvatar`、内置头像图形的按需加载，以及用户图标库内容的批量读取与永久缓存。它不了解 Agent、项目等具体业务语义，只消费 `@app/schemas/custom-agents`、`@app/schemas/agent-icons` 与 `@app/schemas/icon-library-requests` 合同。

## 结构与职责

- `definitions/agentIconGlyphs.ts`：内置头像路径表，与 `@app/schemas/agent-icons` 一一对应。**禁止**在顶层入口静态导入，仅由 `orchestration/loadAgentIconGlyphs.ts` 动态按需加载，避免进入首屏 bundle。
- `adapters/iconLibraryClient.ts`：经 `window.electronAPI.iconLibrary` 调用 preload，并在边界执行 Zod schema parse。
- `functions/entityAvatarGeometry.ts`：纯几何规则——圆角为边长 28%，图形占 66%（边长小于 24 时占 80%），文字 1 字占 50%、2 字占 38%。
- `orchestration/iconLibraryContentCache.ts`：同一帧内的 `icon-library:read` 请求通过 `@linnya/renderer-ui` 的 `createFrameBatch` 合并为一次批量调用（每批不超过合同上限 50 个编号），读回后按编号永久缓存；缺失条目同样记录，传输异常不写缺失缓存以便重试。
- `styles/tokens/avatar-colors.css`：八种实体头像内容色 token（`teal`、`blue`、`violet`、`rose`、`orange`、`amber`、`olive`、`gray`），覆盖浅色/月白与深色主题（深色底为前景 16% 透明度）。属于 domain 内容色板，不进入全局 UI 语义色。
- `ui/EntityAvatar.vue`：支持内置图形、图标库内容（`tintable` 用 CSS mask 上色，其余用 `<img>` 铺满且不加底色；不向 DOM 注入 SVG 源码；未读到前只显示底色）与文字。
