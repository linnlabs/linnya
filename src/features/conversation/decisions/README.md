# 决策卡 HTTP 接口

挂在 `/api/v1/conversation-decisions`，对话界面和工作台共用。规则在[决策卡](../../../app-hosts/linnya/application/conversation-decisions/README.md)，这里只做解析和状态码。

| 请求 | 结果 |
| --- | --- |
| `GET /?conversation_id=` | 该对话提出的卡，以及转交到该对话的卡 |
| `POST /:id/answer` | 以用户身份作答；结果为已接受、已有答复、材料有变化或已关闭 |
| `GET /:id/images/:sha256` | 提卡时的那张图；文件已改写或不在时 404 |

卡片变化时 Desktop 收到 `conversation-decisions-changed`，不带内容，界面重新读取。
