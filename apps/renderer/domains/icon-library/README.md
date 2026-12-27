# 图标与实体头像（Renderer）

`domains/icon-library` 拥有实体头像组件 `EntityAvatar`（按内置图标编号或一两个字绘制）与 `EntityGlyphAvatar`（由图标组件提供外观的内置实体，固定灰色浅底）、选图标浮层 `EntityIconPicker`，以及内置头像图形的按需加载。它不了解 Agent、项目等具体业务语义，只消费 `@app/schemas/custom-agents` 与 `@app/schemas/agent-icons` 合同。

## 结构与职责

- `definitions/agentIconGlyphs.ts`：内置头像图形表，与 `@app/schemas/agent-icons` 一一对应，每个图形由多笔 `stroke` / `fill` 组成，坐标在 24 × 24 画布中间 20 × 20 区域，绘制时用 `viewBox="2 2 20 20"`。图形数据由图标库导出，不手改。**禁止**在顶层入口静态导入，仅由 `orchestration/loadAgentIconGlyphs.ts` 动态按需加载，避免进入首屏 bundle。
- `definitions/iconLibraryMessageCatalog.ts`：选图标浮层中英文文案表，按需注册。
- `functions/`：纯业务规则——头像几何计算（`entityAvatarGeometry`）、头像配色解析与跟随颜色判断（`entityAvatarColors`）、分组图标搜索（`iconSearch`，中文名、英文名和编号都能搜；名称随图形数据维护，按界面语言取）、分组网格键盘移动（`moveInGroupedGrid`）、按用户可见字数截断（`iconTextGraphemes`）。
- `styles/tokens/avatar-colors.css`：八种实体头像内容色 token（`gray`、`teal`、`blue`、`violet`、`rose`、`orange`、`amber`、`olive`）。每种色有浅色底的 `-bg` 与深色前景 `-fg`（覆盖浅色/月白与深色主题，深色主题的浅底为前景 16% 透明度），以及深色底的 `-solid` 与浅色前景 `-tint`（深色主题下不变）。配色合同只存背景色相、浅/深档（`soft` / `solid`）和图标（文字）色相或跟随背景，不存色值；`resolveEntityAvatarColors` 按主题 token 解析出最终背景与前景。属于 domain 内容色板，不进入全局 UI 语义色。
- `ui/`：`EntityAvatar`、`EntityGlyphAvatar`、`AgentIconGlyphShape`（只画 SVG 图形，头像和选图标网格共用）、`EntityIconPicker`（经 `defineAsyncComponent` 懒导出，不进首屏；只有“图标”和“文字”两页，下方分别选图标/文字颜色和浅/深背景）、`EntityIconBuiltinGrid`（按组显示图标与组名，支持分组网格键盘移动）、`EntityIconTextTab`。
