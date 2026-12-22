# 用户自定义内容

用户自己建的 Agent 和图标：界面与对话里的 `linnya agents`、`linnya icons` 共用同一份服务，任何一边改了，另一边都会收到“有变化”。业务规则归 [custom-agents domain](../../../../domains/custom-agents/README.md) 与 [icon-library domain](../../../../domains/icon-library/README.md)，domain 不知道有推送。

- `orchestration/createUserCustomizations.ts`：按数据库创建这两个服务并包上推送。生产环境只在路由配置处创建一次，登记到 runtime owner 后交给界面请求和命令行；另建一份会绕过推送。
- `functions/`：推送的包装。只在内容真的变了时通知；定义相同的保存、重复导入同一个图标、重复移除都不通知。
