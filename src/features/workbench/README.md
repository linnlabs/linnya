# 工作台 HTTP 接口

[路由](./workbenchRouter.ts) 挂在 `/api/v1/workbench`。汇总、活动、已处理、项目状态、进展指定、逐项答复和审核由 [Workbench](../../app-hosts/linnya/application/workbench/README.md) 提供。这里校验请求和响应、映射状态码，不持有清单和权限。

## 用户确认清单

合同见 [workbench-batch](../../../packages/schemas/src/workbench-batch.ts)。首次加载、窗口恢复以及收到 `workbench-changed` 时读取 `GET /api/v1/workbench/batch`，响应禁止缓存。`batch` 为空表示当前无人等确认。只允许勾选 `items` 中的项，`skipped` 提示需要单独处理的原因。

`POST /api/v1/workbench/batch/:id/reply` 只收 `item_ids`。取消传 `null`，确认传非空勾选编号列表，重复编号只执行一次。非法请求、跳过项或清单外的编号返回 400 `workbench.invalid_request`，不会消费清单。清单已撤下、已收过答复或编号过期返回 409 `workbench.batch_closed`。成功返回 `results`，逐项列 `done`、`changed` 或 `failed`，取消时为空。界面不能提交方案、版本或任意新动作。
