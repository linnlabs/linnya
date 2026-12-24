# Canvas renderer kernel

内核消费 Canvas 元素快照，拥有场景、相机、命中、交互意图和绘制资源，不拥有保存、正文解析、Agent、Host store 或 Vue 状态。`index.ts` 只暴露 `CanvasKernel` 合同与创建入口。Pixi 仅出现在 `render/pixi`。

内部职责按资源生命周期划分：`createPixiCanvasKernel` 只初始化 Pixi Application，`PixiCanvasKernel` 连接逻辑/显示场景、相机和原生交互；`CanvasSceneElements` 把一代元素装进场景（按动效计划保留、退场或新建视图，拖动中与编辑中的卡受保护），并持有目标卡、绘制顺序与连线元素；`CanvasCardPresentation` 拥有卡片可见投影、纸面/身份牌及采样回执，`CanvasSelectionProjection` 拥有选择与对齐辅助层，`CanvasFrameDrawing` 独占身份牌准备任务、纯绘制 RAF、上下文状态与出图，`CanvasMultisampleBuffer` 只拥有抗锯齿缓冲。正文/身份牌纹理所有权仍分别属于原缓存，不能因投影拆分再持有或释放一份资源。

卡片外框只有一个真源 `geometry/canvasCardFrame.ts`：纸面贴图的内缩与圆角、卡片材质的投影、选中描边样式，以及 DOM 叠层（编辑器、文档详情）的纸面位置都从这里取；DOM 叠层只画纸面，不画描边。选中、编辑、新建草稿与改尺寸预览都经 `setSelectionFrame` 交给 `CanvasSelectionProjection` 同一条路径描边——编辑中的实测高度、新建草稿（id 为 null）和改尺寸预览只覆盖对应卡的外框，不能在叠层里另画一套边框。纸的选中线离开纸边、与纸面同心；卡的选中是一道贴住卡边的主题色细线，不加光晕或投影；悬停也不改变卡片本身。连线圆点按 `canvasSelectionOutlineCenter` 压在描边中线上。描边向外绘制，叠层盖住纸面时也不会遮掉半条线。卡片材质的投影是独立九宫格精灵，不随卡片颜色染色；纸的贴地阴影仍烘在纸面贴图里。贴图按 4 倍密度绘制，放大后圆角与细描边仍清晰；同时生成多级缩略图，缩小视图时不足一像素的描边不会随采样落点时有时无。

拖动与改尺寸共用 `CanvasCardPreview` 的显示副本：`setDragPreview` 只改位置，`setResizePreview` 改外框（从上边、左边拖时位置一起变），纸面、阴影、连线与选中描边逐帧跟随，`clearDragPreview` 在提交落地或取消后换回目标卡。改尺寸期间及松手后新排版到达前，正文仍是旧排版，由 `CanvasResizeClip` 按纸面形状（内缩与圆角同纸面，只遮这一张卡）裁在纸面内，不压住纸外的选中描边；拖动中该卡不进入正文排版队列，尺寸落地时也不撤旧正文、不补画占位标题；落地后的第一份新正文直接替换旧排版，不做交叉淡变。只改 `heightMode` 不撤正文采样。

拖动（不含改尺寸）中的卡由 `CanvasCardPreview.lift` 提到各自层的最上面（多选保持彼此原有上下关系，分区仍整体在卡片之下）：`CanvasSceneElements.reorder` 同时换绘制次序与空间投影的遮挡次序，被拖的卡整张露出、命中也先落到它，拖进分区时不会压在成员卡下面。只在提层集合变化（手势开始）和松手/取消时各重排一次，不改卡片的 `order` 数据，期间新快照安装照样保持提层。`readDraggedIds` 把这组卡交给页面：拖动中收起选中浮条与卡边“+”，审阅标记按显示位置跟随。`orderViews` 跳过已在正确位置的子节点：Pixi 的 `setChildIndex` 每次都线性查找下标，逐个调用会让整代重排变成平方级。

实时相机、尺寸、主题及 render 下界通过构造时绑定一次的窄读取端口提供，不为每卡/每帧创建上下文对象或复制场景。场景投影仍发生在原输入/任务阶段；通过 renderer-ui 的 createFrameBatch 合并同一帧的绘制请求，标记的纯绘制闭包只执行 Pixi render 与计数。身份牌准备和 8 ms 的位图、场景更新仍在独立任务中推进。显式出图在身份牌准备完成后读取尺寸/主题，保留上下文世代的前后校验；销毁在下一 task 才释放背景纹理并交还 Application，避免原生 paint 微任务中的 context-loss 崩溃。

同一页面的 `parkedCanvasApplication` 只停放一个 Application。宿主在当前项目树出现画布后安排空闲准备，若文件已经等待打开则优先准备。准备阶段建立 1×1 WebGL 上下文并预画着色器，不打开文档。首击与准备重叠时，等准备结束和下一帧回调后，在独立任务里扩大缓冲并装配场景。只分开任务仍可能和链接着色器挤在同一帧。接管时按最新视口恢复尺寸。已经停放好的应用直接接管，切回画布无需等待。若用户先打开，正常路径也先在小缓冲完成同步查询，再扩到目标尺寸。

切换项目、当前项目失去留存资格或插件停用时，释放停放中的上下文。在用的主画布和历史预览继续持有各自的上下文，销毁时按打开时取得的留存信号交还。原资格已经撤销时，即使新项目也有画布，延迟交还的旧应用仍会销毁。回到有画布的项目可再次预热。

Pixi 用到的部件由`canvasPixiEnvironment`引入，只有绘制和滤镜。默认套装里的指针事件、无障碍和 DOM 叠层不装：命中由空间索引和原生 DOM 事件负责，那几样从建好应用起就监听整个页面，停放时也不停。Pixi 的内部调度默认挂在常开的动画循环上，每次屏幕刷新回调一次；它只负责隔一段时间标记该清理的纹理，清理本身在画完一帧之后才做，所以循环停掉，改为每画一帧推一次。画布停着或停放时，页面没有逐帧回调；新增 Pixi 部件时要保持这一点。

交还应用是销毁流程的最后一步，必须在原生 paint 的微任务链结束后另起任务，避免在绘制中释放上下文。视图卸载不能取消这次交还。

停放时释放场景子节点、去掉元素上上一张画布留下的属性，显示缓冲缩到 1×1（全尺寸时 2880×1764 物理像素，四张轮换，约占 GPU 进程 76 MiB），抗锯齿缓冲仍按最后一帧 5 秒后归还，剩余占用随驱动回收而浮动。已有停放的（同时开着历史预览等第二个画布）或上下文已丢失的直接销毁；停放期间上下文被系统收回的，取用时销毁再新建。创建入口先同步询问 GPU 绘制方式再恢复尺寸：恢复尺寸后再问，就要等 GPU 进程把缓冲重新分配完（实测约 30 ms）。隐藏出图窗口是另一个页面，有自己的停放槽。

`setElements(elements,{animateIds,batch})` 安装已提交或由调用方明确管理的场景投影；调用方根据正式提交来源选择动画ID，kernel不识别Agent。`setSelection` 只更新选择。`worldToScreen` / `screenToWorld` 是 DOM 编辑表面定位的共同坐标真源。Pointer 意图由 `onIntent` 发给 feature，最终移动在松手时产生；保存、冲突校验、撤销和组合多选移动由调用方负责。

整代元素安装期间，位图owner仍同步取消过渡、释放纹理和关闭失效ImageBitmap；资源变化回调只在该同步作用域内省去对旧view的重复投影，末尾统一完成新代的可见性、样式和绘制安排。作用域由finally释放，独立内容失效、预算回收和fade完成仍立即更新视图。首次创建/直接移动仍先应用显示位置再计算可见片段，避免旧container边界裁掉新卡。

`setBitmap` 接管 ImageBitmap 的所有权；版本失效、重复缓存键、超预算或销毁都会负责关闭。位图资源有 256MiB 默认预算。纯移动不淘汰正文；染纸/主题切换必须刷新同色墨色，材质切换保留正文。字体、DPR、界面缩放和内容版本的组合键由光栅 capability 提供，调用方在这些条件变化时重新调度。

`setRasterTiles` 接管同一卡片的可见纹理组；卡片可保持完整正文排版宽度，只上传可见横纵切片。`captureImage` 从同一场景输出指定物理比例的 PNG/JPEG，供后台导出使用，调用方保留快照序号并完成文件发布。

分片记录实际scale；分档模式允许高倍片向下复用，精确倍率模式只接受同一采样比例并使用独立内容键。`CanvasBitmapCache` 独占纹理/ImageBitmap生命周期及256MiB LRU，高倍局部补片会裁掉旧低倍的重叠UV，只保留不相交余片，避免透明文字反复叠黑。被裁开的多个Sprite仍只计一次底图字节，最后一个片释放时销毁底图纹理，原图若还开着一并关闭。

远景标题在单个屏幕分辨率图层中按颜色、文档和面积优先避让。标题可以伸进右侧空白（最宽140px），碰到右边相邻的卡就截在它左边缘前4px，不再和下一张卡的标题首尾相接；框住的成员卡不截分区标题。右邻每次重画按横带建一次索引；截短时各前缀宽度按标题只量一次，缩放中可用宽度逐帧变化也只查表。不能把文字字号放大成 `13 / zoom` 后仍用原始纹理分辨率；这会在低缩放下制造巨大文字纹理甚至 GPU OOM。近景文字位图走 DOM 光栅器；卡片还没有任何正文位图时才画标题身份牌。正文只按可见条块出图，已有部分位图的卡在平移、遮挡变化或镜头跳转中露出新条块时，新条块先露纸面等补片，不补画身份牌：图里已有标题，叠上身份牌会错开几像素读成标题闪粗。近景身份牌纹理也不能随每次缩放重建。

地图标题保留160 CSS px边界余量，同倍率小范围平移只移动投影纹理；倍率、标题、主题、内容或尺寸改变才重新排版。正文提取按卡片对象缓存，短标题宽度缓存有4096项上限。遮挡淡影的mask复用同一世界可见条块，不能把已经完全遮住的整卡继续叠画到stencil。

地图标题的150×24屏幕格只索引相邻碰撞候选；真正避让按已经拟合的advance宽度与当前字号1.2倍单行排版框判断，边缘相接允许保留。不能因为两张可读短标题的anchor同格就隐藏其中一个，也不能跨格漏掉实际相交。候选仍消费选中、染纸、文档与面积的既定稳定优先序；左边缘及已知行高已被先前排版框挡住时，在读取标题和measureText之前跳过，避免密集12k候选反复测宽。拟合结果和宽度共用原4096项缓存，18grapheme/140px限制、实际字体字号与LOD阈值不变。该“格子只作宽相位、矩形作最终判断”的边界也见[MapLibre标签碰撞流程](https://github.com/maplibre/maplibre-gl-js/blob/main/src/symbol/placement.ts)及[GridIndex](https://github.com/mapbox/grid-index)，这里不引入依赖或第二套世界空间索引。

标题候选为空时隐藏地图标题Sprite、清理已绘ID与投影身份，不上传整层透明Canvas。纯图片与文档缩略图仍由正文层绘制；重新进入非空候选时必须按当前标题重画，不能复用空层前的旧文字。该规则只判断明确的空候选数组，不扩大到其他裁切或降级场景。

标题前缀与宽度拟合共用浏览器[`Intl.Segmenter`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter)的grapheme边界，保留ZWJ emoji、旗帜及组合音标。UTF-16长度已不超过18/120上限且没有换行的完整短标题直接保留原串，因为grapheme数不会超过UTF-16长度；其余地图首行18组、近景首行120组的前缀仍按需迭代，不为五万字正文展开整篇字符数组；地图继续无省略号、近景与线标签继续使用省略号，既有缓存上限不变。

分区在独立的 `sectionLayer` 绘制，位于连线与卡片之下，与 world 共用相机变换（`placeCanvasWorldLayers`）；排序时分区总在最前（`orderCanvasSceneCards`）。分区是染纸平底加标题，不进遮罩（`CanvasSpatialProjection` 视其为非不透明）、不做正文或位图分片，只在标题条命中（`hitsCanvasCardView`），区内空白点击落到画布上，可以照常框选或双击新建。拖动分区时可见成员一起进入拖动预览；框选只有完整框住分区才选中它。

卡片标记（`canvasCardMarks.ts`）挂在各卡视图容器里，随拖动、动画与显隐一起走：状态是右上角压边的小印签，标签是卡下一行灰字，放不下时从末尾收成“+N”。名称由 `setTagNames` 注入（卡片存的 ID → 当前名称），缺名称的标签不画。缩放低于 0.45 时隐去；文字按 1、2、4 倍缩放档重新采样，连续缩放不反复重画。出图 worker 从渲染请求的 `tags` 取名称，画法相同。

线条纯几何来自 shared/geometry，前后台共用卡边裁切、同侧排开、迟滞与收敛曲线。卡边裁切按纸面算：卡片纸面在几何框内缩 `CANVAS_CARD_PAPER_INSET`（与纸面贴图同一常量，分区没有内缩），端点和箭头尖落在看得见的纸边上，不悬在纸外。同一对卡之间有两条以上直线时（正反方向都算）分道（`canvasStraightLanes`）：中心连线沿法向平移、相邻两道隔 12 世界单位，纸面窄时按较窄那张纸的宽度收拢；道次只按线的 id 排，拖动卡片不换道；各道的标签沿线前后错开，不叠在正中。直线配曲线时不分道，曲线照常同侧排开。Pixi 线适配使用静态世界 Mesh 和相机 uniform 保持 1 CSS px；远景直线与近景曲线缓存分开，缩放不反复 stroke 三角化。线层提供点击、高亮、端点、标签、纸面淡影和超过 3000 条可见线时的选中关系简化。连线标签按屏幕分辨率画在单独一层：100% 及以上保持 12px；`CanvasAppearance.scaleLabels` 开启时（交互画布），缩小到 100% 以下随画面同比例缩小，30% 以下不画，截断仍按 100% 的字号计算（`canvasLineLabelScale`）。出图 worker 与探针不设这一项，标签始终按 12px 画，整板缩小导出时不丢标签。`readEdgeGeometry` 给 DOM 交互实际排开后的坐标，不能由另一个表面猜曲线中点。线画在卡片下方、标签画在最上层，标签锚点取几何中点；中点落进卡片可见纸面时改取线上露在卡片外最长一段的中点，整条被挡住则不画，避免标签盖住正文。`readEdgeGeometry` 返回同一锚点，DOM 标签编辑与连线工具条与画布标签对齐。

拖动时关联边与静态线分层。`createCanvasEdgeLayout` 缓存端点分组，只更新移动卡的连接和同侧排开的邻线，未关联曲线保留原对象。Bézier按控制点凸包到弦段的1/4屏幕像素误差自适应细分，不能按一段长直线的长度生成上百个冗余点。world使用[Pixi RenderGroup](https://pixijs.com/8.x/guides/concepts/render-groups)使相机变换在GPU整组执行，保留图文缩略的原层级。

拖动与场景动画均先投影当前纸面可见区域，再更新连线几何。遮罩只随该空间投影更新，连线预览不得再次重建同一遮罩；被遮挡正文在拖动中露出的规则仍由唯一空间投影负责。

`visibleCards` 保持视口相交的几何语义。世界矩形差按位置/层级缓存，阴影与圆角只取保守内接纸面作遮挡；相机变化只裁视口。`readVisibleCardRegions` 返回仍可见的卡内局部条块，`renderableCards` 排除无可见片段的卡，不改变框选范围。`readMissingBitmapRegions` 使平移只补缺片，同键纹理按片段合并并仍受256MiB LRU预算约束。

纸面淡影先把线层合成，再统一淡化；不能直接把不透明浅色线画在正文上（会擦断笔画），也不能每根线单独加透明度（交叉处会不断变深）。授权文档标题通过 setDocumentTitles 注入，缺失元数据一律显示通用“文档”，不显示内部身份。

内容owner可经 `setThumbnailCards` 指定远景保留画面的卡片，kernel不识别具体插件/文档类型。图片始终保留，普通文档默认标题；`rasterCards` 是当前真正需要正文位图的集合，前后台不能另猜远景规则。

WebGL适配器识别SwiftShader/llvmpipe软件绘图，交互模式自动将实际分辨率限制为1，缩到30%以下时不画底层与幽灵连线、卡片只画纸面（不画投影和发丝边框；软件绘图每帧耗时随每张卡的九宫格层数线性增长），并发送 `render-status` 的“性能受限”状态。`readResolution` 是正文光栅的目标比例；不能仍按窗口DPR生成高倍正文。后台出图明确使用 `renderingMode:'capture'`，保持请求DPR和图像合同，不静默降低导出质量。

图形上下文真正丢失的场合是显卡进程重启。WebGL 资源、画过的二维画布，以及从画布取得的 ImageBitmap（正文出图就是），像素都在那个进程里，会一起没有，Pixi 照原来源重新上传只会得到空白；从 PNG 解出的 ImageBitmap 不受影响。所以丢失当场就清空正文位图、暂停绘制、拒收新图并报告恢复状态；此时或出图期间发生丢失，capture 明确失败。恢复后内核重画自己用二维画布画的贴图（纸面、标题、远景标题、连线标签，见 `rebuildTextures`）；状态印签和 `#标签` 是 Pixi 的 Text，由 Pixi 自己重画。正文归出图编排：丢失当场作废在途的图，恢复后按当时看得见的卡重新出。后台出图的正文分批装入，途中丢失过就整次报错，不交出缺内容的图。以后新增常驻的二维画布贴图，要一起加进这次重画。`WEBGL_lose_context` 只丢 WebGL，发现不了漏掉的重画；visual probe 会真的结束显卡进程，再比较前后像素。

HTML-in-Canvas 开关不可用时正式调度保留标题牌并报告正文能力不可用，不以空白图片冒充成功；真实禁用开关覆盖在 visual probe。

验证：插件 typecheck、lint、test；真实 Electron 入口 `node packages/plugins/canvas/dev/probes/run-render-probe.mjs`。探针的三档场景验证几何、标题 LOD、线与平移，不代表完整业务 UI、全量正文位图吞吐和真实鼠标交互已验收。

正式正文和产品调度的测量入口：`node packages/plugins/canvas/dev/probes/run-performance-probe.mjs`，真实显示窗口、原生 pointer/wheel、DPR 和实际帧间隔，输出三规模×均匀/聚簇结果。`CANVAS_PERFORMANCE_COUNTS=2500` 可定向复演。它输出证据，不自动宣称全部业务或硬件门槛通过；首次正文加载、停手清晰时限、输入回落和内存必须分别检查。

加 `CANVAS_PERFORMANCE_DRAG=1` 可测最多500张选中卡的正式pointer预览与松手intent（这里只测内核，不代替Host提交验收）。整条轨迹必须在窗口内，松手没有产生完整move intent则探针失败。报告记录源码commit/dirty、解锁状态/锁屏事件、实际显示器频率、热状态及原始帧间隔。原始小数始终保留；9/17ms优化目标另按四舍五入到整数毫秒的值判断，绝对性能门槛及同环境回归比较仍使用原始值。优化目标与绝对门槛分别报告，不能互相冒充通过。

`CANVAS_PERFORMANCE_SOFTWARE=1 CANVAS_PERFORMANCE_COUNTS=250` 运行独立SwiftShader/offscreen降级冒烟，输出到单独的canvas-software-probe并明确validHardwareRun=false。它验证自动简化、实际分辨率与状态，不证明真实显卡帧率或手感。

正文补图由独立task批次调度，不占纯绘制RAF闭包。正式可见表面在Page Visibility变成hidden时取消未完成paint，恢复visible后按当前需求重新准备；保留已有纹理，不将后台节流当正文失败。实际paint超时只记录可见性、连接状态、能力和尺寸，不记录正文或Host配置。离屏技术验证可显式关闭这一可见表面策略。

`CanvasSpatialProjection`按512世界px维护卡片几何索引和有界世界格缓存，命中只查询所在格与长卡；长卡不为整篇正文登记数千空格。各格从上层向下扣纸面，拖动只使受影响格失效。已完全被现有上层纸面遮住的低层移动可保留精确投影；不能证明遮挡时立即重算。索引保存独立bounds，避免display对象原地移动后丢失旧几何。`preview-changed`只通知正文投影刷新，不表示已提交内容。

缓存发布时按相同边跨度合并精确相邻片段，消除世界格边界造成的重复DOM及纹理；真实遮挡洞不合并。每轮必须减少片段数，否则立即结束，结果随世界格缓存复用，不放入纯绘制回调。

线Mesh携带每条边的语义颜色索引，浅/深主题通过共享中间墨色palette切换uniform；默认中性线与独立选中高亮保持各自职责。连线标签通过 `CanvasLineLabels` 按（文案、主题、墨色、DPR）在 100% 尺寸下缓存胶囊纹理并复用精灵池，纯平移、拖动与缩放只改精灵位置与缩放，不再每帧重画整屏标签纹理；0 条可见边或无遮挡区时跳过 `AlphaFilter` 离屏合成。与选中或悬停卡片相连的线、以及指针正悬停的线走同一强调层：加深加粗并画在卡片上方，方便看清走向；指针在线上时光标为手指。不能只保存edge.color却把所有边绘为同一颜色。六色双主题、纸面淡影及拖动显露下层均有真实Electron像素断言。

CI可用 `CANVAS_PERFORMANCE_OFFSCREEN=1 node packages/plugins/canvas/dev/probes/run-performance-probe.mjs` 后执行 `node packages/plugins/canvas/dev/probes/verify-counts.mjs`。后者对fixture独立线性可见/命中oracle、空间候选、可见片段、位图预算与队列峰值作确定性断言，并输出counts-summary.json；容量从正式公开stats读取，不按机器锁帧时。离屏输出明确不代表真实GPU性能验收。

`prepareEditing(id)`强制当前单卡按相机×实际DPR精确采样，等待位图接纳后返回ready；常规浏览与缩放统一使用几何采样阶梯（`[0.5, 1, 2, 3, 4, 6, 8]`），消除连续浮点键反复失效与40→41卡换档。已有exact缓存直接复用，能力或资源失败返回unavailable供DOM编辑继续降级。准备期间普通补图不替换该任务；主题/DPR/字体及字体平滑发生变化时，旧结果不能进入新环境。字体平滑只读staging计算CSS，不依赖Host私有设置属性。50张可见卡的即时进入编辑、精确像素与缓存复用在真实Electron门禁验证。

拖动或平移改变需求区域时，同内容、同采样比例的在途正文片仍有效；先接纳它们，再补最新缺片。仅正文/环境/采样改变或卡退出需求时取消，避免每个pointer把仍正确的paint丢掉。拖动曲线按当前相机保持同一1/4屏幕px误差，缩放时重算当前关联曲线，不为每次移动一律生成最大4倍倍率的冗余顶点。

`CANVAS_PERFORMANCE_CPU_PROFILE=1`可生成拖动CPU profile辅助定位；带Profiler的输出明确不计真实硬件基线，不能用它的时延作为性能验收结论。

可见旧/新正文纹理在同一世界位置交叉淡入120ms，连续升级从当前混合权重继续。新层线性淡入并画在旧层上面，旧层按 `1 - p³` 退出（`canvasRetiringBitmapAlpha`）：正文位图是透明底上的字，旧层也线性退出时没变的字中点会淡四分之一，旧层不退则笔画边缘叠深，三次曲线落在两者之间。系统`prefers-reduced-motion`变化会立即完成当前替换并释放退休层；capture和软件GPU降级也立即替换。首图尚未显示时不为未见过的旧片制造淡入。退休层与新层共享唯一位图owner，均计入原256MiB预算；预算紧张先结束退休层，再淘汰LRU，不增加预算。alpha由任务脉冲准备，纯绘制RAF仍只绘制。

外部内容身份只有授权范围（`setRasterScope`）变化才撤下已有位图；内容版本进入正文缓存键，键变了走上面的淡入替换，不先清空。`finishRasterFade(id)` 让调用方在确知新旧画面一致时立即结束替换。`readSettledRaster(id)` 只在这张卡没有替换在进行、只有一档采样且位图盖满整卡时返回当前缓存键和位图片，供卡面记忆读回；返回的位图仍归内核所有，调用方必须同步用完。不会再读回时调 `closeRasterSource(id)`：出图得到的 ImageBitmap 像素也在显卡进程里，留着等于每张卡存两份，所以先上传再关掉原图。画面、覆盖范围和占用统计都不变，只是之后 `readSettledRaster` 返回 null；关掉的纹理没有来源可以重传，不参加 Pixi 的久未使用清理，仍由位图缓存按预算淘汰。软件绘图时这个调用不做任何事，原图照旧留到位图释放：在SwiftShader上图一到就逐张上传、关掉，浏览器会连续几秒不出帧，密集画布整批正文超时。`readStats().bitmapSourceBytes` 是还存着两份的部分。`setRasterAwaited(ids)` 列出正在等上次画面的卡：这些卡只露纸面、不画身份牌，名单由出图编排随每次刷新更新，卡片不在名单里就恢复原规则。

生命周期参考[MapLibre栅格淡入](https://maplibre.org/maplibre-style-spec/layers/#raster-fade-duration)及其[零时长仍保留旧瓦片的问题](https://github.com/maplibre/maplibre-gl-js/issues/2445)：禁用动效也要释放退休资源，不能只把时长设零。系统偏好使用原生[MediaQueryList变化事件](https://developer.mozilla.org/en-US/docs/Web/API/MediaQueryList)，不修改拖动等功能本身。

缩放中每50ms按当前视口重排待办，指针附近的可见正文优先；缩小直接复用更高档位图，放大跨档继续按指针附近渐进补图，不等鼠标释放。复杂正文单批32张、移动时减半为16；短纯文字在同一64任务容量内按像素/DOM预算合批至64张，移动时减半至32，可见正文超过1500张或进入降级时暂停缩放中补图，停手恢复。手动进入编辑的单卡任务优先于远处补图；打开画布时先就位记忆视口再触发首批补图，纯浏览不提前创建隐藏Tiptap编辑器。

macOS硬件探针还读取当前console的IOConsoleLocked与CGS session锁屏事实；powerMonitor的idle只能作辅助。锁屏/未登录/非console用户在创建窗口前拒绝，报告仅保留boolean状态，不写用户身份。被拒绝的新运行写preflight.json并保留上一原始结果；此前仅powerMonitor校验的旧输出不能单独证明解锁态，不得作为正式基线。

光栅回执通过readCard读取当前display事实，不能为每张位图重新分配并扫描整张画布的visibleCards；环境身份校验也不应重复执行缺片矩形差。可见性仍由当前片段验证，旧内容或已退出视口的结果释放。

`node packages/plugins/canvas/dev/probes/run-visibility-probe.mjs`需要已解锁桌面，使用与正式主窗口相同的backgroundThrottling设置，执行原生hide、隐藏期间更新正文、超过paint超时时间后show，并与全新前景绘图比较像素。锁屏在建窗前拒绝；该验证不作为帧率基线。

`readReadiness(ids)`按当前环境、外部内容世代与可见缺片读取正文事实，不泄露正文缓存键。body只有在匹配位图已接纳、120ms替换已完成、该卡可见且随后实际draw后才ready；进入/退出DOM编辑或重新进入视口也须等新draw。overview/thumbnail/outside分别报告，不能充当正文完成；complete要求非空可见交集全部body ready且无精确升级/隐藏暂停。内容序号的几何首帧由调用方另行关联，不能拿位图旧回执替代新提交的实际投影。stats分别报告fadingCards/retiringBytes/retiringTiles，总rasterTiles包含退休层；停手清晰测量必须等待fade归零。

body的`firstPresented`只表示当前正文键已有新像素在非零透明度下完成实际draw，可在仍缺其他片或仍淡入时成立。位图替换和scene淡入分别记录首次alpha大于零时的render下界，上传、alpha零帧和旧正文键不算首显；`ready`继续等待全部可见正文和过渡结束后的draw。调用方以本次变化卡及当前revision关联这两个阶段，不能用首显替代完整正文完成。

授权文档标题按目标差量更新身份牌；内容相同的元数据通知不启动新draw。标题不参与地图优先序，但宽度影响碰撞；本轮已读取宽度的候选（含实际碰撞后被隐藏者）改名时重排，长标题改短后可以重新露出。anchor几何快拒绝的候选不依赖自身宽度，离屏候选也不使每条元数据触发整图重排；依赖集合随投影重建或空候选清除，`hasLabel`仍只代表真已绘制，以保留删除退休语义。thumbnail偏好只改变相应卡片正文/身份牌可见性和标题候选，不改变几何或遮挡，不重新扫描空间投影。退回身份牌仍重新选择代表标签，之后相机改变会按最新候选排版。

初始化对1×1独立RenderTexture执行一次真实`no-batch`Graphics绘制，提前完成首次Graphics程序绑定；这部分成本进入开图耗时，不计主画布renders或正文receipt。临时Graphics/目标在成功和失败时均释放，保留共享白纹理。[Pixi prepare](https://github.com/pixijs/pixijs/blob/v8.22.0/src/prepare/PrepareUpload.ts#L71)仅上传几何/纹理，实际程序绑定发生在[Graphics adaptor](https://github.com/pixijs/pixijs/blob/v8.22.0/src/scene/graphics/gl/GlGraphicsAdaptor.ts#L81)；单小矩形默认batch不能代替这条路径。预热只对新建的 Application 做；接上停放的应用时这些程序已在上一张画布上绑定过，不再预热。

同次离屏绘制包含近景连线使用的AlphaFilter合成程序；只预热Graphics会把首次阻塞留在filter程序。临时filter单独destroy但不销毁共享program，成功和异常路径均释放，不修改实际连线滤镜或透明度。

地图标签按选中、染纸、文档与面积优先；选中变化只作稳定分区并更新相关卡的远景透明度。单卡编辑的精确采样在DOM接管前保持，普通补图不能立即降回档位；相机倍率/环境改变或离开需求后解除。没有安装 Pixi 的指针事件，所有意图都走原生 DOM 事件与唯一空间索引。

场景显示与逻辑target分开：普通指定新增以96%大小淡入160ms，移动220ms，删除保留旧显示120ms；超过200个有效指定ID或显式batch时统一200ms淡入，避免逐卡飞行。删除的显示不再参与逻辑命中，仍持有的位图继续计入原有预算，退休后释放。透明新增阶段不扣除下层正文，地图标签跟随相同alpha。`sceneTransitions`和`cameraTransition`暴露实际未完成任务；正文回执还须等待场景过渡结束后的真正draw。

`readDisplayPosition`返回当前视觉起点。真实拖动在阈值通过后冻结该起点，后续无关增量不重置预览，松手提交明确的绝对positions；取消恢复最新逻辑target。`finishTransitions(ids?)`同步到目标并刷新空间投影；编辑器和只读详情接管前使用它，正在编辑的卡不参与新动画。`animateCamera`默认320ms，用户相机输入从当前显示中断飞行；同值`setCamera`只取消任务，不额外重建投影。系统减少动态即时完成卡片、相机和纹理过渡，清理所有相关定时任务。

`setRasterScope`用于不透明的授权范围。范围变化立即释放当前卡的旧正文及退休纹理，不能把已失去访问权的封面或标签保留120ms淡出；内容版本变化与普通采样升级才允许交叉淡入。

相机中断和系统减少动态参考[tldraw公开动画合同](https://tldraw.dev/sdk-features/animation)：程序定位在用户平移/缩放时让位；shape与camera都必须消费减少动态偏好，不能只关闭相机动画。这里的过渡只修改显示投影，Canvas持久字段与撤销链不受动画tick影响。

近景缺图身份牌使用卡内单行省略标题，卡片标题 15px 常规、分区标题 14px 半粗（命名一片区域，不能读成又一张卡），截短与栅格读同一份字样定义；不能把120字在窄卡内自动折成上百行并溢出纸面。小卡缩小内边距，高度不足一行时不画溢出字形。拟合结果有4096项上限，颜色通过GPU tint改变，避免染纸时重新生成每张身份牌的文字纹理；正文仍保留全部内容。80×32长中文/emoji卡片的真实像素门禁验证纸面之外无标题墨迹。

身份牌由`CanvasIdentityAtlas`集中准备：仍使用固定Pixi8.22的root导出`CanvasTextGenerator`完成整串排版，不拆字，不改system-ui字样、白字tint、DPR或世界坐标；同一串文字的卡片与分区字样各占一项缓存。生成器带`@internal`兼容性标记，因此只由一个窄适配器消费，升级依赖时须重过同机Pixi Text整串像素门禁。借来的Canvas同步复制到自有页后立即归还；frame为临时物理矩形，Texture子框按source.resolution换算为逻辑单位。每个输入/异步批次只更新脏页一次，纯绘制RAF不准备文字。

画布像素尺寸变化（窗口或侧栏拖动）会当场清空绘图缓冲，`resize` 在 ResizeObserver 回调里同步出一帧（`drawNow`），不能等下一帧动画回调，否则每次改尺寸都合成一帧空白。这时有身份牌待准备也当场准备再出帧：缓冲已经清空，没有上一帧可保留，画布变宽露出新标题时（收起侧栏后第一次露出的卡片）分帧准备会把空白交给合成；准备失败仍出这一帧，原错误用`reportError`按未捕获错误上报，不打断调用方对这次尺寸变化的处理。其余路径上的身份牌准备使用独立task，不接在同步场景投影后的微任务链里；已兑现Promise或`queueMicrotask`都不会让浏览器处理输入/绘制。活动身份牌未准备完成前保留上一帧，取消过早安排的新场景draw；准备结束后才安排主画布RAF。准备失败仍安排清除旧像素的draw并传播原错误，销毁取消自有任务；显式出图继续同步准备，不把等待或失败当成成功。

绘图缓冲的像素尺寸由`CanvasBackingSize`管，与显示尺寸分开。重新分配缓冲要同步等GPU进程，侧栏收放这类布局过渡每帧改一次尺寸，逐帧重新分配会占掉过渡的大半时间，GPU进程正忙时单次等待能到一百毫秒以上。`resize`的第四个参数`transient`表示尺寸还在连续变化：只有宽或只有高在变时，缓冲够用就不动，不够就沿这个方向多分配512 CSS px，变宽的过渡只在第一帧分配一次，变窄的过渡期间不分配；宽高同时变化、分辨率变化仍按精确尺寸分配。内核不计时，调用方必须在尺寸停下后不带`transient`再调一次，缓冲才收回到精确尺寸（画布页面的`installCanvasDisplayProjection`在停下200 ms后调）；不带`transient`的调用始终按精确尺寸分配，历史预览、出图worker和验收探针都是这种。画布页面创建内核时传`reserveWindowWidth`：缓冲宽度至少按窗口宽度分配（画布区域不会比窗口宽），收放侧栏、对话栏只改显示框，一次也不重新分配；只靠余量时一次收起仍要分配两次，打开后第一次收起那次能卡一百多毫秒。代价是侧栏、对话栏开着时缓冲比显示区宽，最多与画布铺满窗口时一样大。高度在变时宽度暂时回到显示宽度、余量留在高度方向，停下后再按窗口宽度分配；软件绘制、历史预览、出图worker和验收探针不传这个选项，按显示尺寸分配。元素的CSS盒子始终等于画布视口，`canvas.clientWidth`、`getBoundingClientRect()`照旧可用；缓冲更大时用`object-fit: cover`贴左上角显示，另一个方向是精确的，缩放比例不变，多出的部分被裁掉，所以余量只能留在一个方向。留着余量时`canvas.width`、`canvas.height`大于显示尺寸乘分辨率；同一视野下与精确缓冲相比，内容位置和大小不变，图片与文字位图上有不到0.3%的像素相差1个色阶。

抗锯齿缓冲由`CanvasMultisampleBuffer`自己管，WebGL 上下文不带 antialias、depth、stencil。浏览器自带的 4 倍颜色缓冲和 4 倍深度模板缓冲从打开到关闭一直占着（2880×1764 物理像素下 77 MiB 加 97 MiB），而画布只在内容变化时才画，停着不动时它们全是闲置。现在每帧先画进自己的 4 倍缓冲，再解析到屏幕；画布没有深度测试，附件只建模板（圆角和连线遮罩用，约 19 MiB）。最后一帧 5 秒后归还，下一帧重建，这一帧到 GPU 画完多等 2–7 ms。采样数与 Chromium 的默认值相同，在 Mac 上核对过 14 种操作状态和三套主题，画面逐像素一致。归还后要`flush`：停笔后没有别的绘制推动命令队列，不提交就不会真正释放。解析需要 WebGL 2，拿不到就报`canvas_webgl_required`，不退回 WebGL 1。

它挂在 Pixi 绘制流程的钩子上（`renderer.runners`的`prerender`、`postrender`、`contextChange`、`destroy`，Pixi 自己的各个子系统用的是同一组），建应用时接一次，停放、接管和上下文恢复都跟着应用走。画的一方照常`app.render()`；主画布只能这样画，把`view.texture`或 canvas 元素当绘制目标会绕过它，没有抗锯齿，遮罩也失效。出图和预热着色器画进纹理，不经过它。它运行在 Pixi 的一次绘制内部，纯绘制闭包的检查看不到：每帧只绑定、解析、推后归还，新增逐帧工作要放到绘制之外。

升级 Pixi 时核对三处：上面四个钩子的时机；帧缓冲和模板写在`getGpuRenderTarget`返回对象的两个字段上，Pixi 开始画主画布时从那里取；自己改过绑定后靠`resetState`让 Pixi 重新绑定。新建上下文时 Pixi 会提示一次“上下文没有模板缓冲，遮罩可能不对”，模板在自己的缓冲里，不受影响。

页有2物理px透明间隔，按完整1024×512或更大独立字符串页计账。可见缺图牌持有活动引用，正文覆盖后的视图仍可复用缓存；无活动引用的页可LRU淘汰，最后视图移除时整页释放。页面销毁会清掉所有绑定的子纹理，不能留下已释放source的Sprite。图形上下文恢复时页面自己的二维画布也已丢失内容，全部页作废，由活动绑定重新排字。

页内所有绑定（含隐藏视图）的合计引用只由同一owner的attach/detach同步维护，末次释放以O(1)判定；不能在每张卡改名时复制并扫描整页entry。活动引用仍独立决定预算淘汰：隐藏页即使还有绑定也可回收，销页直接detach全部视图，不经release递归销毁。此边界与[Pixi8.22文字资源引用计数](https://github.com/pixijs/pixijs/blob/v8.22.0/src/scene/text/shared/AbstractTextSystem.ts)的末引用释放原则一致，不引入延迟退休或另一份资源所有权。

`bitmapBudgetBytes`继续限制正文（包括退休层），默认256MiB。正文与身份牌另共用固定256MiB逻辑RGBA纹理估算上限：新页先准入并让正文LRU回收，正文接纳也扣除完整atlas页占用；不把空白槽、隐藏缓存或退休正文漏账。stats分别报告bitmapBytes、identityBytes、identityCanvasBytes和派生estimatedTextureBytes/textureBudgetBytes。CPU Canvas backing另列，不声称这些估算代表驱动或全进程物理内存。所有权与子框遵循[Pixi TextureSource/Texture](https://pixijs.com/8.x/guides/components/textures)，排版来自[固定8.22 CanvasTextGenerator](https://github.com/pixijs/pixijs/blob/v8.22.0/src/scene/text/canvas/CanvasTextGenerator.ts)。

活动页本身超过总容量时明确拒绝分配，不隐藏/延迟正确标题或增加预算。容量异常经既有render-status显示后仍抛出，不能把绘制失败当保存失败或成功出图；视口变化后成功准备会清掉容量提示。相同失败工作集不由纯draw任务无限重试，显式capture仍返回原错误；正文、可见性、DPR或资源变化才重新准备。该边界不影响Backend内容与保存，未证明可容纳的极端活动标题规模不能列入性能支持范围。低于.15的隐藏身份牌不登记活动引用，同倍率平移也遵循同一规则；identityActiveLabels供确定性工作量检查。

`createCanvasCardTextureCaches`仅组合两个owner的预算准入，不拥有UI或GL。独立probe以相同组合入口、2MiB加20,000字节总预算和实际40,000字节ImageBitmap验证：atlas先让旧正文释放，隐藏atlas再让新正文接纳，最终两边都释放；不为测试扩张Kernel公共合同，也不需分配整份256MiB资源。

同内容键下互不重叠的新增片段直接追加，保留已经显示的Sprite/Texture所有权，不为没有旧像素的新区域重建并淡入整张卡。只有没有在途替换时才走追加路径；相交采样升级、内容键切换及仍在进行的旧/新替换继续使用120ms流程。真实Electron门禁验证既有像素在追加前后完全一致、新区域可见、两张底图分别只关闭一次，内存仍计入原预算。

线段四角使用[Pixi Geometry索引缓冲](https://pixijs.download/v8.22.0/docs/rendering.Geometry.html)共享给两个三角形，替代六份重复属性；法向量在每段只求一次。三角形覆盖、曲线细分误差、屏幕线宽、虚线相位及箭头保持同一几何，减少动态连线的CPU填充和GPU上传，不以降低线条质量换帧率。
