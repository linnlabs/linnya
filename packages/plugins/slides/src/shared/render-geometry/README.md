# Render Geometry Shared Contract

这里放 Slides
render-model 的跨端几何契约，供后端几何快照测试和 renderer 预览共同消费。

- `chartGeometry.ts`：图表 frame、gutter、range、坐标映射、像素吸附等纯计算。
- `textGeometry.ts`：只定义跨端文本测量请求、结果与 `RenderTextMeasurePort`
  窄合同，不计算换行或 autofit。正式文本布局由
  [`../textLayout/`](../textLayout/) 拥有，backend 通过 `LineLayoutEngine`
  生成最终逐行结果。
- `imageGeometry.ts`：图片和 SVG Graphic 的 `cover` / `contain` / `stretch` 的
  归一化 source 与 destination 几何。图片先按作者 `crop`（四边裁掉的比例，与
  OOXML `srcRect` 同义）取区域，再对区域应用 fitMode；cover 的取景窗按 `focus`
  （原图坐标）定位，缺省居中。renderer 将它换算为像素裁剪，PPTX adapter 将它
  换算为图片盒和 OOXML `srcRect`，导入时 `srcRect` 原样读回 `crop`；两端不得各自
  重新实现比例计算。
- `boxRotation.ts`：所有 RenderNode 均绕未旋转外框的中心旋转，与 PPTX 保持一致。
  builder 使用像素单位，选区使用英寸单位，共用同一中心与局部 offset；局部子节点和裁剪坐标仍从左上角起算。
- `boxTransform.ts`：选区与质量检查共用的页面坐标变换。按父组顺序累计平移、中心旋转，用同一个矩阵投影矩形四角或形状局部点。矩形的旋转外接范围用于页边检查，不能替代排版留位或证明两个对象相交。

边界要求：

- 只能依赖包内纯类型/纯函数契约；render-model 类型必须从 `../renderModel`
  这个包内权威合同进入，不能在几何子模块里散落直连 host schemas。
- 不能 import Vue、Konva、renderer domain、DOM、`window`、`document` 或
  `BrowserPretextAdapter`。
- renderer 不得通过该目录重新测量、换行或缩放文本；Konva 只消费 backend 已完成的 text
  layout。
- 仍使用 `RenderTextMeasurePort`
  的旧调用方只能把它当跨端测量 DTO；新增正式布局能力必须进入 `shared/textLayout`
  与 backend text engine，不能在这里恢复第二套 solver。
