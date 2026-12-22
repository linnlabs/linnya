# Icon Library Domain

`icon-library` 保存用户自己的图标，供 Agent 头像（以后还有项目图标）按编号引用。共享合同在 [`@app/schemas/icon-library`](../../../packages/schemas/src/icon-library.ts)，本 domain 只负责业务规则、图片处理和 SQLite 持久化；不提供接口、命令或界面，也不与自定义 Agent 等 domain 互相引用。

## 负责与不负责

- 负责：按内容识别 SVG/PNG/JPEG/WebP、尺寸与可读性检查、SVG 原样保存、位图摆正裁方转 PNG、单色判断、改名、移除（内容保留）、按内容去重和恢复已移除条目，以及不读写数据库的图标对照预览。
- 不负责：Agent 或项目如何保存图标编号、页面怎么显示、受管素材的引用统计与清理。Agent 头像只记 `icon-library` 条目编号，条目移除后仍可读取内容继续显示。
- 可预期的失败用 `status: 'failed'` 的判别联合返回：`unsupported_format`、`too_large`（带 `limitBytes`）、`too_many_pixels`（带 `limitPixels`）、`unreadable`、`not_found`。非法名称、损坏的库内数据按合同边界约定显式抛错，不降级为空值或猜测修补。

## 入口与目录

- 公共入口：`index.ts` 导出 `createSqliteIconLibrary(db, options)`、schema provider 和相关类型。`options` 要求时钟 `now`、位图字节上限 `maxBitmapBytes`、位图像素上限 `maxBitmapPixels`；`newId` 缺省用 UUID。位图两个上限从组合处传入仓内统一常量，不在 domain 内另写数值。
- `definitions/iconLibrary.ts`：对外结果、失败联合、图片处理端口与存取端口。
- `functions/iconLibraryRules.ts`：按内容识别 SVG/位图格式、把 SVG 渲染像素判成“可见/是否单色”。
- `orchestration/prepareIconContent.ts`：导入与预览共用的格式识别、大小上限和图片处理。
- `orchestration/createIconLibrary.ts`：导入、改名、移除、列表、读取和预览；导入的图片字节先在事务外异步处理完，再在一个写事务里查重并保存。预览不访问存储，任一文件不合格时返回是哪一个文件和原因。
- `infrastructure/image/`：用 `sharp` 渲染 SVG、把位图转成 PNG，并合成预览图：每行一个图标，左浅底右深底，各按 16/24/40/96 CSS 像素的两倍密度摆放；单色按 Agent 头像的浅色 `#35689f`、深色 `#8fb8e6` 上色，多色与图片保持原样。
- `definitions/iconPreview.ts`：预览输入、结果与渲染端口。
- `infrastructure/sqlite/`：`icon_library_items` 的表、schema provider 与 SQLite 仓储。

## 导入规则

- 按内容识别格式，不信扩展名。位图复用 `detectSupportedImageMediaType`；其余按 UTF-8 文本判断根节点是否为 `<svg>`。
- SVG 上限 256 KB；位图使用组合处传入的仓内统一字节与像素上限。超过字节上限返回 `too_large`，位图像素过多返回 `too_many_pixels`，两种原因分开，界面才能说对。
- **SVG 原样保存，不改写、不清洗**：界面永远用 `<img>` 或 CSS 蒙版显示，浏览器以图片方式打开时不执行脚本、不加载外部资源。**任何调用方都不得把 SVG 插进页面 DOM**，否则存储的脚本会在宿主页面执行。
- SVG 用 `sharp` 渲染一次 64×64：渲染失败或没有任何非透明像素算 `unreadable`。同一份像素里取透明度大于 32 的像素，还原成未预乘颜色后任意两点每通道相差不超过 12 判为 `tintable`。位图一律 `tintable: false`。
- 位图按 EXIF 方向摆正，裁成居中的正方形，缩到最多 256×256（不放大），存 PNG 并保留透明。
- 同样的存储内容（SHA-256 相同）已在库里时直接返回已有条目，不建第二条；已移除的条目恢复原行，名字用这次的。

## 存储与生命周期

一张表 `icon_library_items` 由自己的 schema provider 以幂等 create-only DDL 建立，不提升 `SCHEMA_VERSION`，没有迁移步骤。内容直接存 BLOB：单个图标约 256 KB，几百个也很小，不需要接入受管素材的引用统计和清理。

- 列：`id` 主键、`name`、`media_type`（`image/svg+xml` 或 `image/png`）、`tintable`、`content` BLOB、`content_sha256` 唯一、`created_at`、`removed_at`。
- `rename` 按合同去首尾空白并校验名称；`remove` 只写 `removedAt`，内容保留。
- `list()` 只返回未移除的条目，按创建时间新的在前；`read(id)` 和 `readContent(id)` 包括已移除的条目，`readContent` 同时给出 `mediaType`、`tintable` 和字节。
- 读取元数据按 `@app/schemas/icon-library` 严格解析；`readContent` 还核对 BLOB 与 `content_sha256`，损坏的库内数据显式抛错。

## 验证

```bash
pnpm --dir packages/schemas -s run build
pnpm -s exec vitest run src/domains/icon-library packages/schemas src/electron-main/services/database
```
