# Workbench（跨项目工作台）

按项目显示进展、正在进行的工作和需要用户处理的事。数据来自 `GET /api/v1/workbench/summary`，规则见[读取层](../../../../src/app-hosts/linnya/application/workbench/README.md)；这里只负责取数、分组和显示。

## 边界

- 本 domain 不引用其他 domain。运行步骤与审批原因的说法归 Conversation，时间的写法归本地化，跳转归导航，都经 `definitions/workbenchPresentation.ts` 的 `WORKBENCH_PRESENTATION_KEY` 由 [`WorkbenchPage`](../../app/pages/WorkbenchPage/) 提供。
- 会让工作台过时、但 Host 不转发的事件（文档改动、定时任务、插件启停）由 [`app/workflows/workbench`](../../app/workflows/workbench/) 接上。
- 决策卡收起时只用汇总中的 `PendingDecision` 摘要，角标刷新也不读取材料。展开后页面通过 `decision` 插槽按卡号读取完整卡片，就地显示 Conversation 的卡片组件。读取时显示骨架，失败可重试，收起取消读取。材料变化后由详情接收最新卡片并重新确认。
- 不在这里回答问题、批准命令或改任务状态。这些都打开它原来的地方。

## 显示规则

- 一个项目一张卡。有事、在跑或有异常的项目展开显示。最近一天更新过、有进展文档或产出可看的也展开：活刚做完时，用户回来正是要看进展。其余收成一行，点开可看详情。
- 正在跑的和要处理的都没有时，卡片不画这两栏。
- 失败与中断单独一栏，不计入“需要你”。打开过那段对话后就不再显示，已看记录与侧栏红点共用。真实待办不能关掉，办完自然消失。
- 每个列表先显示前几条，其余点“展开”。展开的项目、列表和滚动位置记在 `store/workbenchViewStore.ts`，从别处返回时还原；重启后清空。
- 有来源没读到时，顶部说明是哪几类并给“重新读取”，对应位置写“未读取”，不显示成零，也不说“没有事”或“没有动静”。单份进展文档读不出来时仍显示文档名，正文处写“未读取”；只有待确认修订数读不出来时仍显示文档内容与入口，数量处说明未读取。侧栏没有已知待办时写“未读取”，有则照常显示已知的数字。
- 重读失败时留着上次的内容，顶部写明是什么时候读到的；期间到达的变化照样补读。整次结果不是最新时，待办和运行的空栏也按“未读取”说明，不当成确定的“没有”。
- 不显示命令原文、本机路径、模型和内部工具名。

## 取数

`orchestration/startWorkbenchLifecycle.ts` 在应用启动时开始，先订阅再读。“需要你”的变化随时重读，侧栏角标要用；只换工具步骤时，工作台打开且窗口可见才读。同一时刻只有一个请求，期间的变化在结束后补读一次。

## 文件

- `functions/`：项目分组、已看异常的过滤、待办的说法，纯函数。
- `store/`：`workbenchStore` 是最近一次汇总，`workbenchViewStore` 是展开与滚动。
- `testing/workbenchScenarios.ts`：合成场景（忙碌、没有任务表、全部安静、空、部分来源读不到）。改外观时先用它们看效果，见 [Desktop 探针](../../../../scripts/development/features/desktop-probe/README.md)。
- 业务测试在 `app/pages/WorkbenchPage/WorkbenchPage.integration.test.ts`，覆盖整次重读失败与部分来源失败时的空栏文案。
