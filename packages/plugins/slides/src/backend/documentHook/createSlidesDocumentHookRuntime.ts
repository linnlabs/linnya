/**
 * @file createSlidesDocumentHookRuntime.ts
 * @description Slides document hook 的运行时装配（阶段 5BD：已从 legacy bridge 迁入包内）。
 *
 * 中文说明：
 * - 优先复用工具执行期已注入的 coordinator（toolContextDecorators 装饰结果）；
 * - 没有注入时按 ToolContext 里的 databaseService 读取包内共享 coordinator；
 * - workspace 节点改名等能力通过 `@plugin/backend/workspaceRuntime` 窄门面消费；
 * - 本文件不允许 deep import host 内部路径。
 */

import { SLIDES_DIFF_MODES, slidesPreviewSettings } from './definitions/slidesDocumentHook';
import type { Database } from 'better-sqlite3';
import { createAspectRatioSlideRasterProfile } from '@plugin/slides/shared/slideRasterization';
import { PresentationPageRasterizationRuntime } from '../features/presentationPageRasterization';
import { DocumentHistoryError, type DocumentHistoryCapability } from '@plugin/backend/documentHistory';
import {
  DocumentVersionDiffError,
  type DocumentVersionDiffCapability,
} from '@plugin/backend/documentVersionDiff';
import type { DocumentDiffDomainSummary } from '@app/schemas/document-version-diff';
import { diffManualEdits, readManualEditsFromDeckSource, SlidesManualEditSourceError } from '../features/presentationManualEditing';
import { stripAuthoringMarkers } from '../sandbox/authoringIdentity';
import {
  createConversationFilePathResolver,
  createWorkspaceService,
  type PluginWorkspaceServicePort,
} from '@plugin/backend/workspaceRuntime';
import {
  readPresentationCoordinatorFromToolContext,
  type PresentationToolCoordinatorPort,
} from '@plugin/slides/backend-tools';
import { getSharedPptCoordinator } from '@plugin/slides/backend-coordinator';
import { duplicateSavedPresentation } from '../features/presentationDuplication/orchestration/duplicateSavedPresentation';
import type {
  SlidesDocumentHookRuntime,
  SlidesDocumentHookRuntimeFactory,
} from './presentationDocumentHookRuntime';

interface SlidesHookDatabaseService {
  getDb(): Database;
}

interface SlidesHookToolContext {
  readonly databaseService?: SlidesHookDatabaseService;
  readonly workspaceService?: PluginWorkspaceServicePort;
  readonly [key: string]: unknown;
}

function isDatabaseService(value: unknown): value is SlidesHookDatabaseService {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'getDb') === 'function'
  );
}

function isWorkspaceServiceLike(value: unknown): value is PluginWorkspaceServicePort {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'getNode') === 'function' &&
    typeof Reflect.get(value, 'renameNode') === 'function'
  );
}

function readToolContext(value: unknown): SlidesHookToolContext {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Slides document hook requires ToolContext-like host object.');
  }
  return value as SlidesHookToolContext;
}

function readDatabaseService(context: SlidesHookToolContext): SlidesHookDatabaseService {
  if (!isDatabaseService(context.databaseService)) {
    throw new Error('Workspace database not available in tool context.');
  }
  return context.databaseService;
}

function readWorkspaceService(context: SlidesHookToolContext): PluginWorkspaceServicePort {
  if (isWorkspaceServiceLike(context.workspaceService)) {
    return context.workspaceService;
  }
  return createWorkspaceService(readDatabaseService(context).getDb());
}

function readFallbackPresentationCoordinator(
  context: SlidesHookToolContext
): PresentationToolCoordinatorPort {
  // write_file/edit_file 不经过 Slides 工具装饰器；这里同样绑定 conversation 文件解析，
  // 否则进程内第一次写入引用 conversation:/ 图片时会因 resolver 尚未绑定而失败。
  const conversationFilePathResolver = createConversationFilePathResolver(context);
  const db = readDatabaseService(context).getDb();
  return conversationFilePathResolver
    ? getSharedPptCoordinator(db, { conversationFilePathResolver })
    : getSharedPptCoordinator(db);
}

export const createSlidesDocumentHookRuntime: SlidesDocumentHookRuntimeFactory = (
  contextValue: unknown
): SlidesDocumentHookRuntime => {
  const context = readToolContext(contextValue);
  const readStablePresentationCoordinator = (): PresentationToolCoordinatorPort => {
    const injectedCoordinator = readPresentationCoordinatorFromToolContext(context);
    if (injectedCoordinator) {
      return injectedCoordinator;
    }
    return readFallbackPresentationCoordinator(context);
  };
  const readStableCodegenPresentationService = () =>
    readStablePresentationCoordinator().getCodegenPresentationService();

  return {
    duplicatePresentation(input) {
      return duplicateSavedPresentation(readDatabaseService(context).getDb(), readWorkspaceService(context), input);
    },
    async createEmptyPresentation(input) {
      return readStablePresentationCoordinator().createEmptyPresentation(input);
    },
    async writeSource(input, writeContext) {
      const result = await readStableCodegenPresentationService().write(
        {
          ...(input.presentationId ? { presentation_id: input.presentationId } : {}),
          source: input.source,
          ...(input.expectedSourceKey ? { expected_source_key: input.expectedSourceKey } : {}),
        },
        {
          conversationId: writeContext.conversationId,
          projectId: writeContext.projectId,
          ...(writeContext.parentId ? { parentId: writeContext.parentId } : {}),
          ...(writeContext.requestedTitle
            ? { requestedTitle: writeContext.requestedTitle }
            : {}),
          ...(writeContext.recordDocumentChange
            ? { recordDocumentChange: writeContext.recordDocumentChange }
            : {}),
        }
      );
      return {
        ...(result.type === 'update' ? { changed: result.changed } : {}),
        presentationId: result.presentationId,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
        buildStatus: result.buildStatus,
        diagnostics: result.diagnostics,
        ...(result.draftStatus ? { draftStatus: result.draftStatus } : {}),
        ...(result.buildFailure ? { buildFailure: result.buildFailure } : {}),
      };
    },
    async readSource(input) {
      return readStableCodegenPresentationService().read(
        { presentation_id: input.presentationId },
        { conversationId: input.conversationId }
      );
    },
    renameCreatedNodeToRequestedFileName(input) {
      const workspaceService = readWorkspaceService(context);
      const node = workspaceService.getNode(input.nodeId);
      if (!node || node.name === input.fileName) return;
      // Codegen builder 会先按 deck 标题建节点；hook 收尾时再对齐用户请求的文件名。
      workspaceService.renameNode(input.nodeId, input.fileName);
    },
  };
};

function requireSlidesHistory(contextValue: unknown, forDiff = false) {
  const coordinator = getSharedPptCoordinator(readDatabaseService(readToolContext(contextValue)).getDb());
  if (!coordinator.history) {
    throw forDiff
      ? new DocumentVersionDiffError('diff_unsupported', 'Presentation history runtime is unavailable.')
      : new DocumentHistoryError('history_unavailable');
  }
  return coordinator.history;
}

export const slidesDocumentHistoryCapability: DocumentHistoryCapability = {
  list(input) {
    return requireSlidesHistory(input.context).list(input.documentId);
  },
  async restore(input, recordDocumentChange) {
    return requireSlidesHistory(input.context).restore(input, recordDocumentChange);
  },
};

const SLIDES_DIFF_EQUIVALENCE_NOTICE =
  'Compares committed deck.js source and manual-edit blocks; excludes independent historical theme inputs and pixel re-rendering differences.';

const SLIDES_SUMMARY_JSON_SAFE_BYTES = 56 * 1024;

function formatSlidesSummaryEnvelope(
  totalItemCount: number,
  payload: DocumentDiffDomainSummary['payload'],
  keptCount: number,
): DocumentDiffDomainSummary {
  return {
    kind: 'slides.manual_edits.v1',
    schemaVersion: 1,
    truncated: keptCount < totalItemCount,
    totalItemCount,
    omittedItemCount: totalItemCount - keptCount,
    payload,
  };
}

function buildSlidesManualEditsSummary(
  beforeSource: string,
  afterSource: string,
  hasUnresolvedDraft: boolean,
): DocumentDiffDomainSummary {
  try {
    const changes = diffManualEdits(
      readManualEditsFromDeckSource(beforeSource),
      readManualEditsFromDeckSource(afterSource),
    );
    const kept: unknown[] = [];
    const buildOk = () => formatSlidesSummaryEnvelope(
      changes.length,
      { readable: true, hasUnresolvedDraft, changes: kept } as DocumentDiffDomainSummary['payload'],
      kept.length,
    );
    for (const change of changes) {
      kept.push(change);
      if (Buffer.byteLength(JSON.stringify(buildOk()), 'utf8') > SLIDES_SUMMARY_JSON_SAFE_BYTES) {
        kept.pop();
        break;
      }
    }
    return buildOk();
  } catch (error) {
    if (error instanceof SlidesManualEditSourceError) {
      return formatSlidesSummaryEnvelope(
        0,
        { readable: false, reason: error.message, hasUnresolvedDraft, changes: [] },
        0,
      );
    }
    throw error;
  }
}

type SlidesVersionDiffHistoryPort = Pick<
  ReturnType<typeof requireSlidesHistory>,
  'listRetainedForDiff' | 'resolveAndReadDiffPair'
>;

export function createSlidesDocumentVersionDiffCapability(
  resolveHistory: (context: unknown) => SlidesVersionDiffHistoryPort,
): DocumentVersionDiffCapability {
  return {
    supportedModes: SLIDES_DIFF_MODES,
    listRetained(input) {
      return resolveHistory(input.context).listRetainedForDiff(input.documentId);
    },
    async resolveAndReadDiffPair(input) {
      const pair = await resolveHistory(input.context).resolveAndReadDiffPair({
        documentId: input.documentId,
        from: input.from,
        to: input.to,
      });
      const projectSource = (source: string) => (input.mode === 'raw' ? source : stripAuthoringMarkers(source));
      const markerNote = input.mode === 'raw' ? '' : ', identity markers omitted';
      return {
        from: pair.from,
        to: pair.to,
        beforeText: projectSource(pair.beforeSource),
        afterText: projectSource(pair.afterSource),
        fromLabel: `deck.js (v${pair.from.order}, ${pair.from.revisionKind ?? 'unknown'}, ${new Date(pair.from.createdAt).toISOString()}${markerNote})`,
        toLabel: `deck.js (v${pair.to.order}, ${pair.to.revisionKind ?? 'unknown'}, ${new Date(pair.to.createdAt).toISOString()}${markerNote})`,
        comparedScope: 'deck_source',
        equivalenceNotice: SLIDES_DIFF_EQUIVALENCE_NOTICE,
        hasPendingChanges: pair.hasUnresolvedDraft,
        domainSummary: buildSlidesManualEditsSummary(pair.beforeSource, pair.afterSource, pair.hasUnresolvedDraft),
      };
    },
  };
}

export const slidesDocumentVersionDiffCapability: DocumentVersionDiffCapability =
  createSlidesDocumentVersionDiffCapability(context => requireSlidesHistory(context, true));

/** 第一页封面复用正式页面光栅化管线，不写会话目录，也不影响保存事务。 */
export const slidesDocumentPreviewCapability: import('@plugin/backend/documentPreview').DocumentPreviewCapability = {
  ...slidesPreviewSettings,
  async getRevision(input) {
    const coordinator = getSharedPptCoordinator(readDatabaseService(readToolContext(input.context)).getDb());
    return (await coordinator.getDocumentBuildState(input.documentId)).versionId;
  },
  async render(input) {
    const coordinator = getSharedPptCoordinator(readDatabaseService(readToolContext(input.context)).getDb());
    const identity = await coordinator.getDocumentBuildState(input.documentId);
    const model = await coordinator.getRenderModel(input.documentId);
    if (model.version !== identity.versionNumber) throw new Error('Presentation preview source changed');
    const profile = createAspectRatioSlideRasterProfile({ id: 'document-preview', slideSize: model.slideSize, viewportWidthPx: input.widthPx, pixelRatio: input.pixelRatio });
    const result = await new PresentationPageRasterizationRuntime().render({ source: { renderModel: model }, slideNumbers: [1], profile }, input.signal ? { signal: input.signal } : {});
    const page = result.pages[0];
    if (!page) throw new Error('Presentation preview has no first slide');
    const preview = await coordinator.getPreview(input.documentId);
    return {
      revisionKey: identity.versionId,
      overview: 'thumbnail',
      summary: preview.slides.flatMap(slide => slide.elements.flatMap(element => element.text ? [element.text] : [])).join('\n').slice(0, 4000),
      image: { dataUri: 'data:image/png;base64,' + Buffer.from(page.bytes).toString('base64'), widthPx: page.widthPx, heightPx: page.heightPx },
    };
  },
};
