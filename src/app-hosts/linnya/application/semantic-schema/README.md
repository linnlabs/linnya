# 标签管理

界面（项目概览文件页“标签”筛选菜单底部的“管理标签…”）和 `linnya schema` 管理命令共用的入口：读出标签与字段、
看用在哪里、预览影响、执行改动、整批撤回。改动本身由[语义层](../../../../domains/semantic-layer/README.md)完成；
本模块负责把[保存的筛选](../project-overview/README.md)在同一事务里一起改写，并把文档、项目和对话名称补齐给界面。

## 合同

`@app/schemas` 的 `semantic-schema-management`，通道 `semantic-schema:manage`，动作：

- `read`：标签（不在回收站的文档数、名称相近的其他标签、带的字段、谁新建的）、字段（类型、选项、挂在哪些标签上、填了值的文档数）与最近 50 批改动。
- `usage`：带这个标签或填了这个字段的文档（按项目分组，最多 200 份）与引用它的保存的筛选。
- `preview`：执行前的影响，不写库。改选项的影响通过试做一次再回滚得到。
- `apply`：执行一批改动，返回这批改动与新的概览。语义层错误（重名、相近名、插件字段只读等）作为失败结果返回，带候选。
- `undo`：整批撤回。
- `set_tag_fields`：整体替换标签带的字段；值不迁移、不删除，不记改动批次。移走字段使角色失效时，回执的 `removed_bindings` 列出命名空间、角色和原字段 ID。

界面按 ID 指定字段。工作区命令可按名称指定全局字段，对文档专属标签的局部字段传稳定 ID。多个局部字段同名且没有同名全局字段时，裸名操作返回 `name_conflict` 和候选字段 ID。

## 整列改型的执行位置

字段管理和 Core CLI 将改型预览、确认以及已提交改型的撤回交给工作区的专用线程。每个工作区一次执行一项，线程打开同一 WAL 数据库，沿用发起请求的身份、影响复核和事务。提交前收到取消时整批回滚。成功提交后，Host 主连接给已有记录订阅发送一次定义刷新，预览和回滚不触发刷新。

改型期间，App Server 可以继续响应其他请求。项目字段保存、字段管理和语义 CLI 的其他写入、需试写后回滚的预览，以及保存筛选的编辑或过期清理在写锁争用时异步等待，在拿到锁后执行原有校验。没有过期建议的筛选列表直接读取。百万条同进程请求的复测入口为 `scripts/benchmark/semantic-retype-requests.ts`。

## 插件字段管理

Host 在 `@plugin/backend/semanticFields` 提供标签范围的字段端口。字段按 ID 定址，工作区复用同一字段的所有对象计入改型影响。插件通过 `withTypeConfirmation` 或 `withUndo` 在布局写事务前准备值和历史快照。回调内的提交函数复核目标字段，并让布局、保存筛选和字段改动随同一事务生效。改成对象引用时可带 `targetTagId`，与新建字段同一校验，在同一写事务里写入；工作区命令的 `change_property_type` 不带目标，改出的关系字段不限目标。改名、删字段、改选项和确认改型的回执都带批次 ID，端口只能撤回经该标签端口登记的批次。见[字段管理合同](../../../../../packages/plugin-host-contract/backend/semanticFields.ts)。

`createRecordUniquePort` 在主连接和字段线程提供相同的项目、容器范围检查，唯一键读写和改型重查由[语义层](../../../../domains/semantic-layer/README.md#记录唯一约束)负责。

磁盘插件可通过 `runRendererFieldWork` 把自己的界面字段操作送入同一工作区队列。Host 从已分派的 Renderer 事件确定插件与用户，加载该插件制品的 `dist/backend/field-work.cjs`；入口同步执行，参数和结果由插件校验。主线程从已登记的清单取得本插件的文档类型，随作业发送。线程开放 `@app/schemas` 及其 `plugins/manifest` 入口、`@plugin/backend/` 下的 `semanticFields`、`semanticTags`、`semanticRecords`（仅本插件文档的 `readWindow`）、`workspaceDocumentProjection`、`workspaceRuntime`（文本快照和文档通知）与 `workspaceWriteTransaction`，提交前重新核对插件启用状态与取消信号。插件的文档操作明细使用同一连接，字段定义和文档刷新在提交成功后送回主线程。

## 保存的筛选

条件里存的是 ID，改名不受影响。其余改动在语义层改动的同一事务里改写整个工作区的保存的筛选，改写前后的定义附在这批改动上：

- 合并：标签条件换成目标标签。
- 删除标签：去掉这个标签条件。
- 删除字段：去掉这个字段的条件；看板按它分列的改回表格。
- 改类型：去掉这个字段的条件（旧值未必还成立）；新类型不是单选时，看板按它分列的改回表格。
- 删除选项：去掉用到被删选项的条件。

撤回时只恢复之后没再被改过的筛选（当前定义仍是改写后的样子），其余跳过并返回个数。
界面在每次写入后重读文档与保存的筛选；正在看的保存的筛选若被改写，按新定义重新套用，界面上临时条件里已不存在的标签或字段去掉。

## 验证

```bash
pnpm exec vitest run src/app-hosts/linnya/application/semantic-schema src/app-hosts/linnya/application/core-cli
```
