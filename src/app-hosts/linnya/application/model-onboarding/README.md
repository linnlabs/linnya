# 模型注册的共享步骤

[正式 Provider](../provider-onboarding/README.md)、[自定义 API](../custom-api-onboarding/README.md) 和[本地 Ollama](../ollama-onboarding/README.md) 从各自的命令出发，经过这里的[公开入口](./index.ts)构造交给 Model Catalog 的注册计划。HTTP 字段校验与错误映射留在[路由层](../../../../electron-main/routes/modelOnboardingRouter.ts)。

## 端点和模型

- [端点匹配与绑定](./functions/registrationEndpoint.ts)检查协议、命名空间、地址和认证方式。各入口负责判断账号归属、候选是否唯一、是否允许沿用凭据。复用时要沿用原有的资源 ID 和协议端点 ID，二者用途不同。
- [对话模型投影](./functions/buildRegisteredChatModel.ts)供新建和刷新使用。图片输入、工具回放、容量和分组由调用方按模型事实提供。专用能力仍使用各自的 route 合同。
- 凭据写入、失败回滚和变更发布归 [Model Catalog](../../../../domains/model-catalog/README.md)。应用层传递端点选择，避免重复保存凭据或重复发布目录。

## 提交与恢复

正式 Provider 和本地 Ollama 通过[单模型注册编排](./orchestration/registerConfiguredProviderModel.ts)先记归属意图，再提交目录，最后确认归属。目录提交失败时撤销意图。撤销失败或提交后归属确认失败时保留意图，交给启动恢复。后者已经有可用模型，仍向调用方返回成功。

自定义 API 没有正式连接归属。它在[分组注册](../custom-api-onboarding/orchestration/registerCustomApiModels.ts)中先写新模型的可见性，再带目录版本一次发布整组。拆成逐个写入会使失败批次部分可见，刷新也必须保留分组自己的版本检查。
