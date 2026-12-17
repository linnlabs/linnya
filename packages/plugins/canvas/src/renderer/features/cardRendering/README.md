# 正文卡片投影

`content.ts` 暴露受管图片和文档标签的 DOM
hydrate，前台与后台只消费已授权的资产/当前标题事实。标签复用 markdown-document-core 的固定 icon/label 槽与 CSS，图标由公开 RendererUI
DocumentIcon 生成一次后克隆；不在纯正文包加入 Vue，不查 Workspace 或递归预览。

批量正文装配按正式 DOM 排版，独立报告单卡内容准备失败；一张不可访问图片不阻塞同批文字卡。长卡依据完整排版高度显示裁切状态，切片保持完整正文排版宽度。实际绘制经 textRasterization
capability 的一次 paint
atlas，再裁出独立像素所有权的 ImageBitmap，不让小碎片持有整页 backing。

Renderer 组合层调度只补当前世界可见片段中尚无纹理的部分；同一正文版本的片段可合并。移动不使正文失效，染纸会改变同色深墨，颜色须参与正文键。元数据通过 readContentKey 精确失效，旧异步结果不能覆盖新的授权标题/状态。失败在当前键下保留错误，显式 retry 后重试，不无限热循环。

`shared/appearance` 是纸面、标题、正文、辅助墨色的唯一色板。`content` 公开的
`installCanvasCardInk`
由编辑器、Renderer与离屏正文共同消费，同源CSS提供标题/辅助层级和长卡底部淡出；作者显式行内颜色保留。前后台共同调用
`createCanvasCardRasterBatch` 的批量测高/裁切/paint流程。

`resolveCanvasDisplayImages(assets, signal)`
为前台与隐藏 worker 生成长边不超过 2048 的受管显示源，原资产字节和正文 assetId/src 不改。先在 bitmap 层缩小再创建 DOM 图片；原图与派生 bitmap 在成功和失败时均关闭，同时只解码一张原图，避免绕过纹理预算。照片缩放保留 JPEG/WebP 有损格式（PNG 保留无损透明），支持
`URL.createObjectURL` 时以 `blob:` 地址缓存并按实际字节计入 32MiB 上限（淘汰与
`clearCanvasDisplayImageCache` 时统一 revoke），并暴露
`readCachedCanvasDisplayImage`
供重开画布直接复用、避免重复 IPC。查看原图继续走 Host 原资产。

墨色样式是公开资源 `styles/canvasCardInk.css`；正式 Renderer
contribution 显式声明其 URL，隐藏 worker 与探针各自显式导入同一文件。函数入口不隐式注入样式，也不复制 fade 规则。

短纯文字的合批按实际输出片段像素与DOM内容成本判断：额外扩展到64张时，累计不超过1Mi像素、512个普通段落/文字节点和16Ki字符；移动时容量与工作量减半。复杂正文、图片解码、公式和标签保持原32/16批次，不改变采样质量、单页4096边长、64任务容量或位图预算。这样小卡不必为每32张串行等待一次paint，也不会把64张复杂卡当作同一份轻量工作。

文字卡的表格单元格与正文共用同一套字号和行高；单元格最后一个内容块不留段距，空段落保留一行高度，规则由 `markdown-document-core` 的 `style.css` 提供，编辑态、前台光栅和后台测高不各自补差值。卡面根的字号和行高由 `styles/canvas.css` 定住，不受共享正文样式的加载先后影响。

文档卡由 `createCanvasDocumentSurface` 委托 `@linnya/document-preview`
生成，它也是行内引用与对话引用的用户预览表面。顶部类型图标与文件名、正文 14px 字号、间距、按卡宽换行都只有一份实现。Workspace
Markdown 输入正式 JSON 与受管资源，直接渲染图片、图表、公式和引用，不再截断 Agent
Markdown 或删除图片。静态位图按卡高构建可见前缀；选中详情复用同一表面并允许滚动全文，完成后才撤下位图；两者都只在纸面内显示，还有下文时在纸面底边淡出，选中前后首屏一致。声明
`overview: 'thumbnail'`
的类型仍使用其正式封面。光栅成功、失败与取消均释放对应表面资源。
