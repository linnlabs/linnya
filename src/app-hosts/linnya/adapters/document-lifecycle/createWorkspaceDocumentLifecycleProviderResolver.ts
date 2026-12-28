import { withDocumentRecordTagCopy } from './documentRecordTagLifecycle';
import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import { recordScopedDocumentAction } from 'src/domains/action-ledger';
import { createMarkdownDocumentStore } from '../../application/markdown-image-assets';
import type Database from 'better-sqlite3';
import {
  getDocumentTypeBackendHook,
  type DocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import type { DatabaseService } from '../../../../electron-main/services/database';
import type { WorkspaceService } from '../../../../electron-main/services/workspace/workspace';
import {
  attachCitationNodesToDocJson,
  buildMarkdownDocumentFromAnswer,
  createDefaultMarkdownDocument,
  isCitationNodeHydrationData,
  markdownTextDocumentBuilder,
  removeMarkdownAnnotations,
  type AdmitAvailableMarkdownImage,
  type CitationNodeHydrationData,
} from '../../../../domains/markdown';
import type {
  WorkspaceDocumentCreateRequest,
  WorkspaceDocumentLifecycleProvider,
  WorkspaceDocumentLifecycleProviderResolver,
} from '../../../../features/workspace/document-lifecycle/definitions/workspaceDocumentLifecycle';
import { findFormatOwnershipByNodeType } from '../../plugin-registry/formatOwnershipCatalog';
import { buildPluginRuntimeDisabledMessage } from '../../plugin-registry/pluginRuntimeAccess';

export function createWorkspaceDocumentLifecycleProviderResolver(params: {
  readonly db: Database.Database;
  readonly databaseService: DatabaseService;
  readonly workspaceService: WorkspaceService;
  /** 只有把回答另存为文档的入口需要；其他入口仍走严格准入。 */
  readonly admitConversationImage?: (conversationId: string) => AdmitAvailableMarkdownImage;
}): WorkspaceDocumentLifecycleProviderResolver {
  const markdownProvider = createMarkdownLifecycleProvider(params);
  return (documentType) => {
    if (documentType === 'document') {
      return markdownProvider;
    }
    const registeredHook = getDocumentTypeBackendHook(documentType, { includeDisabled: true });
    if (!registeredHook?.createDocument && !registeredHook?.duplicateDocument) {
      return undefined;
    }
    const enabledHook = getDocumentTypeBackendHook(documentType);
    return createPluginLifecycleProvider({
      registeredHook,
      enabledHook,
      databaseService: params.databaseService,
      workspaceService: params.workspaceService,
    });
  };
}

function createMarkdownLifecycleProvider(params: {
  readonly db: Database.Database;
  readonly workspaceService: WorkspaceService;
  readonly admitConversationImage?: (conversationId: string) => AdmitAvailableMarkdownImage;
}): WorkspaceDocumentLifecycleProvider {
  const documentStore = createMarkdownDocumentStore(params.db);
  return {
    displayName: 'Markdown',
    defaultDocumentName: '未命名文档',
    enabled: true,
    disabledMessage: 'Markdown 是永久启用的内建文档类型。',
    create: async request => {
      // 解析是异步的，必须在写事务之前完成；节点与首个正文版本随后在同一事务里落库，不会留下空文档。
      const { content, omittedImageCount } = request.initialMarkdown?.trim()
        ? await buildInitialMarkdownContent(request.initialMarkdown, request, params.admitConversationImage)
        : { content: createDefaultMarkdownDocument(), omittedImageCount: 0 };
      if (!content) throw new Error('Markdown 正文解析失败，未创建文档。');
      let documentId = '';
      createWorkspaceWriteTransaction(params.db, () => {
        documentId = params.workspaceService.createDocument(
          request.projectId,
          request.name,
          request.parentId,
          'document',
        );
        documentStore.createDocument(documentId, content);
        recordScopedDocumentAction(params.db, { projectId: request.projectId, documentId, documentType: 'document', action: 'create' });
      })();
      return { documentId, ...(omittedImageCount > 0 ? { omittedImageCount } : {}) };
    },
    duplicate: async request => {
      let documentId = '';
      createWorkspaceWriteTransaction(params.db, () => {
        const content = removeMarkdownAnnotations(documentStore.getDocument(request.sourceDocumentId));
        documentId = params.workspaceService.createDocument(
          request.projectId,
          request.name,
          request.parentId,
          'document',
        );
        documentStore.createDocument(documentId, content);
        recordScopedDocumentAction(params.db, { projectId: request.projectId, documentId, documentType: 'document', action: 'create' });
      })();
      return { documentId };
    },
  };
}

/** 正文与引用来源一起成形；快照不合格时整次创建失败，不能把引用悄悄降成普通文字。 */
async function buildInitialMarkdownContent(
  markdown: string,
  request: Pick<WorkspaceDocumentCreateRequest, 'initialCitations' | 'initialAnswerConversationId'>,
  admitConversationImage: ((conversationId: string) => AdmitAvailableMarkdownImage) | undefined,
) {
  const { document, omittedImageCount } = request.initialAnswerConversationId === undefined
    ? { document: await markdownTextDocumentBuilder.buildStructuredDocFromMarkdown(markdown), omittedImageCount: 0 }
    : await buildFromAnswer(markdown, request.initialAnswerConversationId, admitConversationImage);
  const citations = request.initialCitations;
  if (!document || !citations) return { content: document, omittedImageCount };
  const hydration: Record<string, CitationNodeHydrationData> = {};
  for (const [ref, data] of Object.entries(citations)) {
    if (!isCitationNodeHydrationData(data)) throw new Error(`引用 [@${ref}] 的来源快照不合法，未创建文档。`);
    hydration[ref] = data;
  }
  return { content: attachCitationNodesToDocJson(document, hydration), omittedImageCount };
}

function buildFromAnswer(
  markdown: string,
  conversationId: string,
  admitConversationImage: ((conversationId: string) => AdmitAvailableMarkdownImage) | undefined,
) {
  if (!admitConversationImage) throw new Error('当前入口没有装配对话图片准入，不能把回答创建为文档。');
  return buildMarkdownDocumentFromAnswer({ markdown, admitImage: admitConversationImage(conversationId) });
}

function createPluginLifecycleProvider(params: {
  readonly registeredHook: DocumentTypeBackendHook;
  readonly enabledHook: DocumentTypeBackendHook | undefined;
  readonly databaseService: DatabaseService;
  readonly workspaceService: WorkspaceService;
}): WorkspaceDocumentLifecycleProvider {
  const unavailableMessage = buildPluginLifecycleUnavailableMessage(params.registeredHook);
  const context = {
    databaseService: params.databaseService,
    workspaceService: params.workspaceService,
  };
  return {
    displayName: params.registeredHook.displayName,
    defaultDocumentName: buildPluginDefaultDocumentName(params.registeredHook),
    enabled: !!params.enabledHook,
    disabledMessage: unavailableMessage,
    ...(params.registeredHook.createDocument
      ? {
          create: async request => {
            const create = params.enabledHook?.createDocument;
            if (!create) throw new Error(unavailableMessage);
            // 插件文档类型的创建钩子不接收正文；带正文的请求必须明确失败，不能建出一篇空文档。
            if (request.initialMarkdown !== undefined) {
              throw new Error(`${params.registeredHook.displayName} 不支持带正文创建。`);
            }
            const result = await create({ context, projectId: request.projectId, parentId: request.parentId, name: request.name });
            if (result) recordScopedDocumentAction(params.databaseService.getDb(), {
              projectId: request.projectId, documentId: result.documentId, documentType: params.registeredHook.docType, action: 'create',
            });
            return result;
          },
        }
      : {}),
    ...(params.registeredHook.duplicateDocument
      ? {
          duplicate: async request => {
            const duplicate = params.enabledHook?.duplicateDocument;
            if (!duplicate) throw new Error(unavailableMessage);
            const invoke = (readCopiedFieldIds?: (id:string) => Readonly<Record<string,string>>) => duplicate({
              ...(readCopiedFieldIds ? {readCopiedFieldIds} : {}),
              context,
              sourceDocumentId: request.sourceDocumentId,
              projectId: request.projectId,
              parentId: request.parentId,
              name: request.name,
            });
            const result = await (params.enabledHook?.ownsRecordTag
              ? withDocumentRecordTagCopy(params.databaseService.getDb(), {...request, type:params.registeredHook.docType}, request.sourceDocumentId, invoke)
              : invoke());
            if (result) recordScopedDocumentAction(params.databaseService.getDb(), {
              projectId: request.projectId, documentId: result.documentId, documentType: params.registeredHook.docType, action: 'create',
            });
            return result;
          },
        }
      : {}),
  };
}

function buildPluginDefaultDocumentName(hook: DocumentTypeBackendHook): string {
  const label = hook.displayName.trim() || hook.docType;
  const extension = hook.fileExtension?.trim();
  const suffix = extension && !label.endsWith(extension) ? extension : '';
  return `未命名${label}${suffix}`;
}

function buildPluginLifecycleUnavailableMessage(hook: DocumentTypeBackendHook): string {
  const ownership = findFormatOwnershipByNodeType(hook.docType);
  if (!ownership) {
    return `${hook.displayName} 文档类型后端 hook 未启用。`;
  }
  return buildPluginRuntimeDisabledMessage({
    pluginId: ownership.pluginId,
    pluginName: ownership.pluginName,
    action: `操作 ${ownership.label} 文档`,
  });
}
