# 决策卡 HTTP 接口

挂在 `/api/v1/conversation-decisions`，对话界面和总览共用。规则在[决策卡](../../../app-hosts/linnya/application/conversation-decisions/README.md)，这里只做解析和状态码。

| 请求 | 结果 |
| --- | --- |
| `GET /?conversation_id=` | 该对话提出的卡，以及转交到该对话的卡 |
| `GET /:id` | 总览展开时读取单张完整卡，含当前材料状态与版本。卡不存在时返回 404 |
| `POST /:id/answer` | 以用户身份作答；结果为已接受、已有答复、材料有变化或已关闭 |
| `GET /:id/images/:sha256` | 在该卡同摘要的引用中返回第一份仍匹配的原图，全部不可用时返回 404 |

完整卡的 `proposal.body` 是 Markdown 原文。图片、文档和文件按归一化地址对应 `proposal.materials`，状态数组与其同序。两张并排的图分别按摘要取图。远端内容不由此接口代理。

答复提供 `option_id`、`note` 和 `materials_revision`。都不选时 `option_id` 为 `null`，需在 `note` 写非空要求，否则返回 400。普通提交的版本为 `null`，确认材料变化时原样回传已展示的版本。若材料已变且版本不符，返回 `materials_changed` 和最新卡片供重新查看。

卡片变化时 Desktop 收到 `conversation-decisions-changed`，不带内容，界面重新读取。
