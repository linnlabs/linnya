# Renderer Shared Utils

`apps/renderer/shared/utils` 存放渲染端跨模块复用的纯工具，不包含业务规则或 domain 状态。

## 操作系统平台判断：`@/shared/utils/platform`

渲染端外壳（`app/`）与各业务域（`domains/`）需要区分 macOS 与 Windows（如快捷键修饰键、窗口按钮留白、系统文件管理器名称、平台策略文案）时，统一从 `@/shared/utils/platform` 导入，不再在各处直接读取 `navigator.platform` 或各自拼接 `navigator.userAgent` 正则：

- `isMacPlatform()` / `isMacUserAgent(userAgent)`：判断是否为 Apple / macOS 平台（统一基于 `navigator.userAgent`）。
- `isWindowsPlatform()` / `isWindowsUserAgent(userAgent)`：判断是否为 Windows 平台。
- `resolveFileManagerPlatform(userAgent?)`：返回 `'windows'` 或 `'mac'`，用于区分“文件资源管理器 / File Explorer”与“Finder”。

> 插件包（`packages/plugins/*`）按宿主/插件隔离边界独立构建，不直接导入 Host 内部 `@shared/*`。
