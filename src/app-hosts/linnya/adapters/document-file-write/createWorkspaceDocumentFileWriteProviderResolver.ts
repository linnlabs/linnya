import { checkMarkdownSnapshot } from '../backend-renderer-requests';
import { getMarkdownDocumentReferences, projectMarkdownReferenceContent, projectMarkdownReferencePendings, buildMarkdownReferenceReadProjection } from '../../../../domains/markdown/features/document-references';
import { getMarkdownDocumentReferenceRuntime } from '../../application/markdown-document-references';
import { createMarkdownDocumentStore } from '../../application/markdown-image-assets';
import { createMarkdownImageSourceResolver, type MarkdownImageSourceContext } from '../../application/markdown-image-assets';
import type Database from 'better-sqlite3';
import { writeMarkdownAnnotationAuthor } from '@app/schemas';
import type { ToolContext } from 'src/tools/types';
import type { PluginToolContext } from '@linnya/plugin-host-contract/backend/toolRuntime';
import type { BackendPluginDocumentChange } from '@linnya/plugin-host-contract/backend/documentChange';
import {
  getDocumentTypeBackendHook,
  type DocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import {
  prepareMarkdownImageInput,
  collectMarkdownImageSources,
  writeMarkdownDocumentFromText,
  locateMarkdownAnnotationComments,
  resolveMarkdownEscapeEquivalentText,
  prepareMarkdownFileWrite,
  prepareMarkdownDocumentReferences,
  projectMarkdownFileEditText,
  projectMarkdownFileWriteSnapshot,
  type MarkdownFileWriteSnapshot,
  type MarkdownFileWriteResult,
  MarkdownFileWriteConflictError,
} from '../../../../domains/markdown';
import { requireCitationRefAllocator, requireCitationSourceResolver, type CitationRefAllocatorPort } from '../../../../domains/citation';
import type {
  WorkspaceDocumentFileWriteProvider,
  WorkspaceDocumentFileWriteProviderResolver,
  WorkspaceDocumentFileWriteResult,
} from '../../../../features/workspace/document-file-write/definitions/workspaceDocumentFileWrite';
import type { ToolOwnerResultCommit } from '../../application/run-resumption';
import type { ActionLedgerRecorder } from '../../../../domains/action-ledger';
import type { WorkspaceMutationPublisher } from '../../../../features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceDocumentUpdatedEvent } from '../../../../features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { createSqliteWorkspaceDocumentMutationPort } from '../../../../features/workspace/document-mutation/infrastructure/sqlite/createSqliteWorkspaceDocumentMutationPort';
import { findFormatOwnershipByNodeType } from '../../plugin-registry/formatOwnershipCatalog';
import { buildPluginRuntimeDisabledMessage } from '../../plugin-registry/pluginRuntimeAccess';
import { resolveCommentAuthor } from '../document-comments/commentAuthors';

type FileWriteContext = PluginToolContext & MarkdownImageSourceContext & Pick<ToolContext, 'readMarkdownRevisionSettings'>;

export function createWorkspaceDocumentFileWriteProviderResolver(params: {
  readonly db: Database.Database;
  readonly context: FileWriteContext;
  readonly mutationPublisher?: WorkspaceMutationPublisher;
  readonly resultCommit?: ToolOwnerResultCommit<WorkspaceDocumentFileWriteResult>;
  /** Host 分发口的粗账：每次成功写入记一条，绑定的执行者来自工具上下文。 */
  readonly actionLedger?: ActionLedgerRecorder;
  /** 同一执行者的细账端口，交给插件在提交事务里登记版本引用（项目由这里按请求绑定）。 */
  readonly pluginDocumentChangeLedger?: ActionLedgerRecorder;
}): WorkspaceDocumentFileWriteProviderResolver {
  const markdownProvider = createMarkdownFileWriteProvider(params);
  return documentType => {
    if (documentType === 'document') {
      return markdownProvider;
    }

    const registeredHook = getDocumentTypeBackendHook(documentType, { includeDisabled: true });
    if (!registeredHook?.writeDocument) return undefined;
    return createPluginFileWriteProvider({
      registeredHook,
      enabledHook: getDocumentTypeBackendHook(documentType),
      context: params.context,
      ...(params.actionLedger ? { actionLedger: params.actionLedger } : {}),
      ...(params.pluginDocumentChangeLedger
        ? { pluginDocumentChangeLedger: params.pluginDocumentChangeLedger }
        : {}),
    });
  };
}

function createMarkdownFileWriteProvider(params: {
  readonly db: Database.Database;
  readonly context: FileWriteContext;
  readonly mutationPublisher?: WorkspaceMutationPublisher;
  readonly resultCommit?: ToolOwnerResultCommit<WorkspaceDocumentFileWriteResult>;
  readonly actionLedger?: ActionLedgerRecorder;
}): WorkspaceDocumentFileWriteProvider {
  const documentStore = createMarkdownDocumentStore(params.db);
  const workspaceMutation = createSqliteWorkspaceDocumentMutationPort(params.db);
  const references = getMarkdownDocumentReferences(params.db);
  if (!references) throw new Error('Markdown reference capabilities were not bound.');
  const referenceRuntime = getMarkdownDocumentReferenceRuntime(params.db);
  const readerId = JSON.stringify([params.context.conversationId, params.context.runId]);
  const captureSnapshot = (documentId: string): MarkdownFileWriteSnapshot => projectMarkdownFileWriteSnapshot({
    content: documentStore.getDocument(documentId),
    pendings: documentStore.getPendingRevisions(documentId),
    versionNumber: documentStore.getLatestVersion(documentId)?.version_number ?? null,
  }, buildMarkdownReferenceReadProjection(references, documentId, documentStore.getDocument(documentId), documentStore.getPendingRevisions(documentId)));
  // 无引用文档不要求引用运行端口；按需调用仍须经过正式Host绑定，不能构造本地替代分配器。
  const allocator: CitationRefAllocatorPort = { allocate: anchors =>
    requireCitationRefAllocator(params.context).allocate(anchors) };
  return {
    displayName: 'Markdown',
    enabled: true,
    disabledMessage: 'Markdown 是永久启用的内建文档类型。',
    locateAttachedText: locateMarkdownAnnotationComments,
    resolveEquivalentEditText: resolveMarkdownEscapeEquivalentText,
    prepareEdit: async request => {
      const snapshot = captureSnapshot(request.identity.documentId);
      if (snapshot.currentText !== request.currentText) throw new MarkdownFileWriteConflictError();
      return { text: await projectMarkdownFileEditText(snapshot, allocator), sourceKey: snapshot.sourceKey };
    },
    write: async request => {
      params.resultCommit?.prepare();
      const revisionMode = params.context.readMarkdownRevisionSettings?.().mode;
      const formatResult = (write: MarkdownFileWriteResult) => {
        const changed = hasMarkdownWriteChanges(write);
        return {
          changed,
          textMetrics: write.textMetrics,
          observation: buildMarkdownFileWriteObservation({
            operation: request.operation,
            path: request.identity.path,
            replacedCount: request.replacedCount,
            changed,
            direct: write.directVersion !== undefined,
            pendingCount: write.pendingCount,
            citationSourceCount: write.citationSourceCount,
            cancelledCount: write.cancelledCount,
            createdAnnotationCount: write.createdAnnotationIds.length,
            updatedAnnotationCount: write.updatedAnnotationIds.length,
            deletedAnnotationCount: write.deletedAnnotationIds.length,
            omittedAnnotationCount: write.retainedAnnotations.omitted.length,
            alteredAnnotationCount: write.retainedAnnotations.altered.length,
          }),
        };
      };
      const snapshot = captureSnapshot(request.identity.documentId);
      if (request.expectedSourceKey !== undefined && request.expectedSourceKey !== snapshot.sourceKey) throw new MarkdownFileWriteConflictError();
      const imageInput = await prepareMarkdownImageInput({
        markdown: request.content,
        existing: collectMarkdownImageSources(documentStore.getDocument(request.identity.documentId), documentStore.getPendingRevisions(request.identity.documentId)),
        resolve: createMarkdownImageSourceResolver(params.context),
      });
      const prepared = await prepareMarkdownFileWrite({
        snapshot, targetText: imageInput.markdown, allocator,
        resolver: {
          resolveSources: refs => requireCitationSourceResolver(params.context).resolveSources(refs),
          resolveSourcesByUrl: urls => requireCitationSourceResolver(params.context).resolveSourcesByUrl(urls),
        },
      });
      const referenced = await prepareMarkdownDocumentReferences({ port: references, readerId, sourceDocumentId: request.identity.documentId, sourceKey: snapshot.sourceKey, existingContent: documentStore.getDocument(request.identity.documentId), pendings: documentStore.getPendingRevisions(request.identity.documentId), targetText: prepared.targetText, pendingMetaByMarkdown: prepared.pendingMetaByMarkdown });
      const write = await writeMarkdownDocumentFromText({
        revisionMode,
        checkSnapshot: checkMarkdownSnapshot,
        projectPendings: pendings => projectMarkdownReferencePendings(references, request.identity.documentId, pendings),
        projectContent: content => projectMarkdownReferenceContent(references, request.identity.documentId, content).content,
        assertReferenceBindings: () => references.assertBindings({ sourceDocumentId: request.identity.documentId, bindings: referenced.bindings }),
        documentStore,
        documentId: request.identity.documentId,
        targetText: referenced.targetText,
        expectedCurrentText: request.expectedCurrentText,
        expectedSourceKey: snapshot.sourceKey,
        toolName: request.operation === 'edit' ? 'edit_file' : 'write_file',
        pendingMetaByTargetIndex: referenced.pendingMetaByTargetIndex,
        pendingMetaByMarkdown: referenced.pendingMetaByMarkdown,
        imageSources: imageInput.imageSources,
        annotationAdmission: writeMarkdownAnnotationAuthor(
          resolveCommentAuthor(params.db, params.context.runId, params.context.conversationId ?? null),
        ),
        touchDocumentUpdatedAt: workspaceMutation.touchDocumentUpdatedAt,
        commitResult: write => {
          const result = formatResult(write);
          params.resultCommit?.commit(result);
          // 与正文、pending 同事务；规范化后无变化的写入不算改动。
          if (result.changed) {
            params.actionLedger?.record({
              projectId: request.identity.projectId,
              documentId: request.identity.documentId,
              documentType: request.identity.documentType,
              action: 'update',
              ...(write.directVersion ? {
                beforeRef: write.directVersion.beforeId,
                afterRef: write.directVersion.afterId,
              } : {}),
            });
          }
        },
      });
      const result = formatResult(write);
      if (result.changed) {
        const hasAnnotationChanges =
          write.createdAnnotationIds.length > 0 ||
          write.updatedAnnotationIds.length > 0 ||
          write.deletedAnnotationIds.length > 0;
        params.mutationPublisher?.publish(
          createWorkspaceDocumentUpdatedEvent({
            node: {
              id: request.identity.documentId,
              project_id: request.identity.projectId,
              type: request.identity.documentType,
            },
            mutationKind: write.directVersion ? 'version' : hasAnnotationChanges ? 'incremental' : 'pending',
            versionNumber: write.directVersion?.number,
            source: 'tool',
          })
        );
      }
      // 写入会换掉正文版本，旧的读取基线随之失效。引用身份在这次提交里刚核对过，直接记到新版本上，
      // 否则同一次运行里接着改这份文档，都要先把自己刚写的内容重读一遍。
      if (referenced.bindings.length > 0) {
        const writtenSnapshot = captureSnapshot(request.identity.documentId);
        referenceRuntime.registerBindings({
          readerId,
          sourceDocumentId: request.identity.documentId,
          sourceKey: writtenSnapshot.sourceKey,
          bindings: referenced.bindings,
          unprojectableReferenceIds: [],
        });
      }

      return result;
    },
  };
}

function hasMarkdownWriteChanges(write: MarkdownFileWriteResult): boolean {
  // 原样写回预览全文也可能接受了旧提议，此时没有新 edits，仍有一次正式版本变化。
  return write.directVersion !== undefined || write.edits.length > 0 || write.cancelledCount > 0 ||
    write.createdAnnotationIds.length > 0 ||
    write.updatedAnnotationIds.length > 0 ||
    write.deletedAnnotationIds.length > 0;
}

function buildMarkdownFileWriteObservation(params: {
  readonly operation: 'edit' | 'write';
  readonly path: string;
  readonly replacedCount?: number;
  readonly changed: boolean;
  readonly direct: boolean;
  readonly pendingCount: number;
  readonly citationSourceCount: number;
  readonly cancelledCount: number;
  readonly createdAnnotationCount: number;
  readonly updatedAnnotationCount: number;
  readonly deletedAnnotationCount: number;
  readonly omittedAnnotationCount: number;
  readonly alteredAnnotationCount: number;
}): string {
  const facts: string[] = [];
  // pendingCount 是文档当前总数，不能用它证明这次请求改变了正文或批注。
  if (!params.changed) {
    facts.push('本次规范化后正文和评论无变化');
  }
  if (params.cancelledCount > 0) facts.push(`已撤回 ${params.cancelledCount} 块正文修订`);
  if (params.direct) facts.push('已直接写入正文');
  else if (params.pendingCount > 0) facts.push(`当前正文修订 ${params.pendingCount} 块待确认`);
  if (params.createdAnnotationCount > 0) {
    facts.push(`评论 ${params.createdAnnotationCount} 条已创建`);
  }
  if (params.updatedAnnotationCount > 0) {
    facts.push(`评论 ${params.updatedAnnotationCount} 条已更新`);
  }
  if (params.deletedAnnotationCount > 0) {
    facts.push(`评论 ${params.deletedAnnotationCount} 条已删除`);
  }
  const replacement = params.operation === 'edit' ? `，请求替换 ${params.replacedCount ?? 0} 处` : '';
  const citation = params.citationSourceCount > 0
    ? `当前全文可解析引用来源：${params.citationSourceCount}。`
    : '';
  const retained = describeRetainedAnnotations(params.omittedAnnotationCount, params.alteredAnnotationCount);
  return `已处理 Markdown 文件：${params.path}${replacement}；${facts.join('，')}。${retained}${citation}`;
}

/** 写入照常成功，Agent 容易据此告诉用户批注已删或已改；回执要写明实际结果和该怎么转述。 */
function describeRetainedAnnotations(omitted: number, altered: number): string {
  if (omitted + altered === 0) return '';
  const attempts = [
    ...(omitted > 0 ? [`写入内容里缺少 ${omitted} 条，没有删除`] : []),
    ...(altered > 0 ? [`写入内容改动了 ${altered} 条，改动没有保存`] : []),
  ].join('；');
  return `评论只能由写的人修改，别人写的或带有别人回复的不能删除，是否解决由用户决定。本次原样保留：${attempts}。` +
    '可以用 linnya comments reply 回复它们。如果用户要求删除、修改或标为已解决，请如实说明评论仍在文档里，并请用户在编辑器里自行处理。';
}

function createPluginFileWriteProvider(params: {
  readonly registeredHook: DocumentTypeBackendHook;
  readonly enabledHook: DocumentTypeBackendHook | undefined;
  readonly context: PluginToolContext & MarkdownImageSourceContext;
  readonly actionLedger?: ActionLedgerRecorder;
  readonly pluginDocumentChangeLedger?: ActionLedgerRecorder;
}): WorkspaceDocumentFileWriteProvider {
  const unavailableMessage = buildPluginFileWriteUnavailableMessage(params.registeredHook);
  return {
    displayName: params.registeredHook.displayName,
    enabled: typeof params.enabledHook?.writeDocument === 'function',
    disabledMessage: unavailableMessage,
    write: async request => {
      const writeDocument = params.enabledHook?.writeDocument;
      if (!writeDocument) throw new Error(unavailableMessage);
      const pluginLedger = params.pluginDocumentChangeLedger;
      const result = await writeDocument({
        context: params.context,
        projectId: request.identity.projectId,
        documentId: request.identity.documentId,
        documentName: request.identity.documentName,
        content: request.content,
        ...(request.expectedSourceKey ? { expectedSourceKey: request.expectedSourceKey } : {}),
        ...(pluginLedger
          ? { recordDocumentChange: (change: BackendPluginDocumentChange) => pluginLedger.record({ ...change, projectId: request.identity.projectId }) }
          : {}),
      });
      // 插件写入是异步边界，粗账在插件提交成功后另行写入。插件已在提交事务里登记细账时，
      // 账本按同一调用同一文档跳过这条；没登记（例如编译失败只存了草稿）时由它记下这次写入。
      if (result.changed !== false) {
        params.actionLedger?.record({
          projectId: request.identity.projectId,
          documentId: request.identity.documentId,
          documentType: request.identity.documentType,
          action: 'update',
          ...(result.versionNumber !== undefined ? { afterRef: String(result.versionNumber) } : {}),
        });
      }
      const observation = params.enabledHook?.formatWriteObservation
        ? params.enabledHook.formatWriteObservation({
            path: request.identity.path,
            inode: request.identity.inode,
            result,
            operation: request.operation,
            ...(request.replacedCount !== undefined
              ? { replacedCount: request.replacedCount }
              : {}),
          })
        : result.changed === false
          ? `${params.registeredHook.displayName} 文件无变化：${request.identity.path}。`
          : request.operation === 'edit'
            ? `已编辑 ${params.registeredHook.displayName} 文件：${request.identity.path}，替换 ${request.replacedCount ?? 0} 处。version_number: ${result.versionNumber}。`
            : `已写入 ${params.registeredHook.displayName} 文件：${request.identity.path}。version_number: ${result.versionNumber}。`;
      return {
        observation,
        changed: result.changed,
        ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
      };
    },
  };
}

function buildPluginFileWriteUnavailableMessage(hook: DocumentTypeBackendHook): string {
  const ownership = findFormatOwnershipByNodeType(hook.docType);
  if (!ownership) {
    return `${hook.displayName} 文档类型后端 hook 未启用，不能写入该文档。`;
  }
  return buildPluginRuntimeDisabledMessage({
    pluginId: ownership.pluginId,
    pluginName: ownership.pluginName,
    action: `写入 ${hook.displayName} 文件`,
  });
}
