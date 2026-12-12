# 文档预览 Host 适配

`createWorkspaceDocumentPreviewReader`
装配 Workspace 身份、Markdown/插件 provider、文本回退和有界文件缓存。Markdown 的正文规则归 Markdown
owner；其他文档类型的只读渲染仍由其正式 provider 提供。

`createMarkdownPreviewResources` 只负责跨域组合：引用经 documentReferences
SDK 解析当前源/目标项目范围；受管图片经 documentImageAsset
SDK 验证文档归属与内容完整性；手动图片复用 media feature 的 `doc-image`
locator 解析，并收窄到源文档私有目录。后者与 Electron 协议及复制共用[受管路径解析](../../../../features/system/media/functions/resolveManagedReadPath.ts)。从 `DocumentMedia` 根逐段检查，文档目录自身也在检查范围内。原地址和每次链接跳转都必须在源文档子树内，越界时拒绝，真实缺失保留文件系统的缺失错误。预览只派生有界像素，不建立媒体目录、不注册资产、不修改原始图片。

列图片清单时，宿主先检查受管图片的文档归属。首次读取原图时，SDK 核对字节长度、SHA-256、格式和编码尺寸，并从文件头取得按 EXIF 方向校正后的显示尺寸。完整像素校验在入库时完成。显示尺寸按 `assetId` 缓存在进程内，后续查询仍检查归属。手动插入的图片从文档私有媒体目录读取文件头。

取图片字节时，`readImageVariant` 先确认来源和归属。受管原图请求直接返回校验过的原始字节。显示档位写入 `document-preview-images/`，缓存键由编码版本、图片身份和档位组成。受管图片以原图的 SHA-256 标识内容，多篇文档可以复用同一份派生图，各自读取时仍须持有该资产。手动图片以路径、修改时间和文件大小标识。相同缓存键的并发生成请求共享一次编码。派生图按 EXIF 方向转正，只缩小，JPEG、WebP 保持原格式，其余转 PNG 以保留透明度，动图取静态首帧。

完整正文、图片身份、图表 spec 与样式继续放在 canonical
JSON，展示处理交给内容 owner 的唯一只读 renderer。

格式和缓存合同见
[Markdown 预览](../../../../domains/markdown/features/document-preview/README.md)
与 [document-preview](../../../../domains/document-preview/README.md)。
