# 画布排布计划

`backend/capabilities/canvasComputation` 的 `createCanvasComputationRuntime({workerPath})` 在一个有界 Node worker 中调用本 feature 的树、网格与 ELK 分层算法。`layout(request,signal)` 接收带提交序号的快照、范围、方向与位置/尺寸保护名单，返回只含位置修改的命令和诊断。每条修改携带原卡片 baseRevision；本 feature 不写数据库、不批准大改、不替调用方重试旧结果。调用方必须在正式共同提交入口重验版本、锁定和编辑保护。

宽高使用快照里正式测量后的尺寸事实，不按字数估算。未选中的卡、锁定卡和受保护卡作为障碍，排布只移动允许范围；整组避让既有障碍。显式 groups 分开排布并互相避让，不创建隐式分组身份。

范围内含分区或分区成员时，`layoutCanvasSections` 先按分区处理：每个区内有连线的卡用所选算法排，零散卡在下方排成网格；可移动的分区收紧到刚好包住成员（移动命令此时额外携带分区的 width/height），再按阅读顺序逐行紧挨着摆并整体避开范围外障碍；不在范围内的分区原地排它的成员。不在范围内的成员保持在区内的相对位置随分区整体平移，范围内的成员排在它们下方；只给分区时就是整区平移，区内摆放和分区大小都不变。区内有锁定或正在编辑的成员时分区留在原地，并作为其他分区的障碍，避免框与卡分开。其余卡照常分组排布，并避开排好的分区。

按区排布有两个可选项，都不给时结果与没有这两个选项时相同：

- `sectionsPerLine`（1–100 的整数）：每行最多几个分区，direction=down 时是每列；不小于分区数就是一行（一列）排完。不给时按面积折行：一行不超过各区总面积开方的约 1.6 倍。只数这次会移动的分区，留在原地的分区不占名额；范围内没有分区时不起作用。它只决定在哪里换行，区与区的间隔、阅读顺序和整体避障不变。
- `followSectionLinks`：区内按网格排的卡（tree、layered 下是没有区内连线的卡，grid 下是全部成员）改按跨区连线定先后，让卡贴近它连到的其他分区的卡，跨区连线少交叉。只在有跨区连线的卡之间调换格子，其余卡留在原来的格子；区内连线块、随分区平移的成员和留在原地的分区里的卡不换位置，只给别的区当参照；连到分区外的卡不参与。各区按阅读顺序扫描三遍（正、回、正），正扫只参照前面的区，回扫只参照后面的区，结果确定。它调的是网格里的先后而不是坐标：direction=right 配 `columns: 1`（每区一列）、direction=down 配不小于区内卡数的 `columns`（每区一行）时，先后才正好是垂直于阅读方向的上下（左右）次序；不留空位去对齐另一区的卡。

树状排布用迭代遍历支持长链；环或多父节点选先到的父节点，其他线原样保留。树与分层的层距默认 80；参与排布的线带标签时，按其中最宽的标签统一放宽（`canvasLayoutLayerGap`，标签尺寸口径与渲染共用 `canvasLineLabelGap`），同层卡之间没有线，不为标签留位置。网格按实际列宽/行高排布。ELK 只存在于 `adapters/elk`，选用 0.12.1 的 EPL-2.0 分支；不把它导入 Renderer 或 Backend 主线程。结果不包含换行、正文、颜色或连接关系修改。

Worker 组合 entry 为 `backend/orchestration/canvasComputationWorker.ts`，从本 feature 的独立 `worker.ts` 公共入口执行，构建成独立 Node CJS 闭包；最多一个运行任务和8个待办。AbortSignal 终止真实计算，销毁会拒绝所有剩余任务。共同提交的外部500条预算由调用方负责，不能偷偷拆批冒充原子排布。

验证：`canvasLayoutRuntime.integration.test.ts` 实际构建并启动 worker，覆盖三种算法的尺寸/范围/障碍、环、12000节点长链、取消后新快照，以及按区排布的每行个数、跟随跨区连线和锁定成员所在分区留在原地。ELK 不用测试替身替换。

真实Node执行结果带`computation`：正式requestId、计算快照sequence、algorithm、origin=node-worker及未舍入executionMs。计时只包住Worker内完整plan/算法await，含范围解析与组避让；不含排队、启动线程、模块导入或IPC。纯plan没有时钟，不伪造0。CLI/Renderer只透传本次真实计算；正式回执重试返回computation:null、replayed:true，预演仍实际计算但外层标dry-run，测量不写入文档或历史回执。

`pnpm exec tsx packages/plugins/canvas/dev/probes/layoutTimingProbe.ts --count 300 --samples 5 --algorithm layered`收集独立真实Worker采样与P50；它是固定尺寸事实的技术fixture，不替代T13模型实际任务。T13应从正式CLI响应采同一computation字段，并排除null重放与失败项，不用shell总时长替代算法耗时。
