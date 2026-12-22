# File Manager 模块

> 统一管理文档的生命周期、保存策略和自动保存的轻量级协调模块。

## 目标

- **统一入口**：集中管理 _当前活动文件_ 的打开、保存、自动保存、关闭前保存等生命周期逻辑
- **可扩展**：通过注册机制，让 Markdown 与插件提供的 Slides、Canvas 等类型可插拔接入
- **与 fileStore 解耦**：`fileStore` 专注状态（路径、dirty、loading…），具体操作交由 File Manager 调用对应的文档类型 handler 实现
- **可观测性**：便于记录「哪种类型文件在何时触发了保存」，方便排查自动保存问题
- **自动保存统筹**：统一管理自动保存定时器，避免在各视图/组件内重复监听

## 目录结构

```
apps/renderer/domains/workspace/services/file-manager/
├── handlers/
│   └── markdown.ts
├── orchestrator.ts   # 串行编排器（避免竞态）
├── index.ts          # 模块实现（注册/激活/保存协调，统一走 orchestrator）
├── README.md         # 本文档
└── setup.ts          # 模块初始化（注册所有 handlers）
```

## 核心概念

| 名称                    | 说明                                                                                             |
|-------------------------|--------------------------------------------------------------------------------------------------|
| FileSessionDescriptor   | 当前活动文件的描述，包括 `documentId` / `type` / `displayName` / payload（扩展字段）               |
| FileTypeLifecycleHandler| 各文档类型需实现的接口（`open` / `save` / `close`）                                               |
| SaveReason              | 保存触发原因（手动、自动、pre-save hook、视图切换、关闭前…）                                     |
| registerFileTypeHandler | 注册某种文件类型的处理器（markdown、slides 等）                                                 |
| activateFileSession     | 低层 runtime 激活入口，只允许 app-level navigation 编排在 DocumentSurface ready 后调用             |
| requestSave             | 显式保存和自动保存必须有会话，无会话时返回失败并显示保存失败通知                                             |
| saveDeactivateThen       | 编排 API：保存(view-switch) → 关闭会话 → 执行 action（用于离开文档 runtime，防止并发插队）        |
| markActiveFileDirty     | 统一设置 dirty 状态（比如插件视图在内容变动时调用）                                         |

## 竞态问题与编排策略（重要）

File Manager 需要同时面对多个“并发入口”：

- UI 打开文档：`activateFileSession(...)`
- 自动保存定时器：`requestSave('auto')`
- app-level navigation：离开 workspace、切到旁路场景、切换文档时触发保存/关闭
- 关闭窗口 / before-unload：显式请求保存

如果这些入口不做统一串行化，会出现典型竞态：

- open 尚未完成就触发 auto-save（保存落到错误 session 或出现 `NO_ENGINE`）
- 保存与 close 交错（close 先销毁引擎，save 再执行导致失败）
- 多次视图切换导致并发保存/关闭

因此模块内部引入了 `orchestrator.ts`，把所有会改变 `activeSession / filePath / 保存状态` 的操作统一收口到**单队列串行编排**。

## 生命周期

1. **注册阶段**  
   ```ts
   registerFileTypeHandler({
     type: 'markdown',
     async open(session) { ... },
     async save(ctx) { ... return true },
   });
   ```

2. **打开文件**  

   业务层和 UI 层不要直接调用 `activateFileSession`。打开文档必须先走
   `apps/renderer/shared/ports/workspaceNavigationPort.ts` 或
   `apps/renderer/app/layout/orchestration/workspaceNavigation.ts`，由 app/layout 负责：

   - 取消旧打开 intent；
   - 保存并 deactivate 旧 session；
   - 挂载对应 `DocumentSurface`；
   - 等待 `documentSurfaceRuntimePort` ready；
   - 最后调用 `activateFileSession`。

   `activateFileSession` 是 file-manager 的低层 runtime API，不是跨 domain 导航 API：

   ```ts
   await activateFileSession({
     type: 'slides',
     documentId: node.id,
     displayName: node.name,
     payload: { projectId },
   });
   // 内部会（串行执行）：
   // - 保存并关闭旧会话（如有）
   // - 设置 activeSession
   // - 调用 handler.open()
   // - 更新 fileStore.setFilePath（对 sheet 可能延迟到 open 后）
   ```

3. **保存/自动保存**  
   - 根据 `activeSession.type` 找到对应 handler 执行 `save()`；保存前的业务收尾由文档 owner 负责
   - 窗口关闭、AI 调用和转移前使用 `saveBeforeAction`。它与切换时的 `saveDeactivateThen` 都在队列内判断是否需要保存。无会话且没有修改时直接继续，有会话时即使未标脏也执行保存钩子。
   - 切换前保存被拒绝时，`saveDeactivateThen` 默认抛出 `FileSessionSaveFailedError`，保留原会话并中止后续动作。轮到执行前已作废的离开用 `signal` 跳过，不再保存用户可能又在编辑的文档。保存期间用户可能已改去别处，导航用 `confirmLeave` 在关闭前确认，返回 `false` 时保留会话、不执行后续动作。标签关闭流程据此保留标签，并优先展示文档处理器给出的失败原因。
   - 自动保存由模块内部的统一定时器（基于 `fileStore.autoSaveInterval`）触发

4. **标记脏状态**  
   - 在文档类型内（如 Slides 编辑器）发生用户修改时，调用 `markActiveFileDirty(true)`
   - dirty 由文档类型 owner 根据实际提交快照更新；file-manager 不覆盖保存期间的新输入

5. **离开文档 runtime**

当你需要离开 workspace、进入知识库/项目设置、关闭文档或切换文档时，必须走 `workspaceNavigation`。它会在 DocumentSurface 仍然挂载时先执行保存和 deactivate，再切换 scene 或卸载文档 runtime：

```ts
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

await getWorkspaceNavigationPort().openKnowledgeBase();
```

## 保存失败通知

文档类型处理器优先报告具体失败原因。处理器静默拒绝、抛错或离开前仍有新输入时，由 file-manager 统一报告未保存，调用侧不再叠加通用错误。未保存的内容报错交给[全局通知区](../../../../app/notification/README.md)按 `documentSaveNotificationKey` 保留，手动、自动、切换、移动前等保存成功后只撤下对应文档的报错。静默拒绝的判断也只检查同一文档。无会话时根据是否还有本地修改决定是否保留，无法确定文档身份时由用户关闭。手动保存成功不另发通知。

文档已随删除项目、删除文档或删除文件夹而不存在时，Markdown 保存根据后端错误码 `DOCUMENT_NOT_FOUND` 按取消收尾：清除该文档的未保存状态并撤下已有失败通知，不弹提示也不留常驻通知。其他保存失败仍提示：错误带 `userMessage` 时按产品文案显示具体原因（如引用不可保存，或本地编辑与远端修改重叠、文档并发重排且已保留本地内容），其余失败显示通用产品文案（如“保存出错”），不展示后端英文原文或内部编号。保存处理器和 Editor 的刷新/修订提示共用同一错误文案解析，保证同一冲突在两处显示同一句说明。

## 自动保存策略

- File Manager 在初始化时会：
  - 读取 `fileStore.autoSaveInterval` 并启动唯一的自动保存定时器
  - 当有活动会话且文件 dirty 时，定时器调用 `requestSave('auto')`
  - 当用户修改 `autoSaveInterval` 时自动重启定时器
- 其他组件（AppLayout、EditorContext、Sidebar 等）只需在需要保存的场景调用 `requestSave(reason)`，不再手动序列化或直接访问 handler

## 文档类型接入

文档类型贡献 `FileTypeLifecycleHandler`，由 file-manager 注册并串行调用。Markdown 的 handler 通过 Editor [文档会话](../../../editor/features/document-session/README.md) 打开、保存和关闭；不能直接把 Editor JSON 写入 `save-document`，也不能在打开或保存完成后额外清空 dirty。

handler 保存成功代表其快照已持久化，dirty 是否清除由 owner 决定。切换视图或关闭窗口前，如果保存期间仍产生未保存输入，file-manager 不继续卸载文档。插件使用同一生命周期合同，自行维护其内容和保存状态。

通过该模块，任何新文档类型仅需：
1. 实现 `FileTypeLifecycleHandler`
2. 在初始化时注册 handler
3. 打开文件时调用 `activateFileSession`

即可自动获得统一的保存/自动保存/关闭前保存能力。

会话公开合同独立位于 `definitions/fileSession.ts`，取消规则位于 `functions/fileSessionCancellation.ts`。类型 handler 依赖这些窄入口，不回引加载 handler 的 index；原 index 继续重导出，取消错误的类身份保持唯一。

导航调用 `isFileSessionOpen` 判断能否复用正文。打开过程中 `getActiveFileSession` 已能提供目标身份，供同一流程读取上下文。只有 handler 成功完成的会话才会让 `isFileSessionOpen` 返回真。

Markdown 的主动保存和离开流程先通过文档会话的 `flushMarkdownSourceDraft` 提交原位源码，再检查 dirty。提交失败时沿用保存失败的离开拦截。定时保存不结束原位编辑。正在写的评论在切换、关闭文档和调用 Agent 前由 `settleMarkdownCommentDraft` 写进正文，写不成时同样留在原文档；手动保存和定时保存不动它。文档节点或正文版本已被删除时，后端返回稳定错误码 `DOCUMENT_NOT_FOUND`，保存按取消收尾，不阻塞后续离开。
