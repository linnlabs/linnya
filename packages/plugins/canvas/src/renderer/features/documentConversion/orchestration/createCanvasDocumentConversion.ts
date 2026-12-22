import { normalizeWorkspaceNodeName } from '@app/schemas';
import { createTimer } from '@linnya/renderer-ui';
import type { CanvasCardId } from '@plugin/canvas/shared';
import {
  CanvasCommitOutcomeError,
  requireWritableCanvas,
  type CanvasDocumentSession,
} from '../../canvasDocument';
import { canvasText, canvasUserMessage, CanvasUserError } from '../../localization';
import type {
  CanvasConversionNotice,
  CanvasDocumentConversionPort,
  CanvasTextCard,
} from '../definitions/canvasDocumentConversion';
import {
  canvasFolderChoices,
  readCanvasConversionBlock,
  suggestCanvasDocumentTitle,
} from '../functions/canvasDocumentConversion';
import { createCanvasDocumentConversionState } from '../store/createCanvasDocumentConversionState';

/** 结果提示停留时长：够读完并点“撤销”，又不长期占着状态区。 */
const NOTICE_DURATION_MS = 10_000;

/** 画布拒绝转换时给用户的说明；其余失败沿用画布通用文案。 */
function conversionFailureMessage(error: unknown): string {
  if (!(error instanceof CanvasCommitOutcomeError)) return canvasUserMessage(error);
  const reason = error.result.results.find(outcome => outcome.status === 'skipped')?.reason;
  if (reason === 'element_locked') return canvasText('canvas.convert.blocked.locked');
  if (reason === 'element_missing') return canvasText('canvas.convert.missing');
  return canvasText('canvas.convert.changed');
}

type ConversionState = ReturnType<typeof createCanvasDocumentConversionState>;

/**
 * 结果提示上的后续动作。撤销只复原卡片，文档留在文件里；要删由用户在提示里点，
 * 并像侧栏删除一样先确认，因为删除在界面上没有恢复入口（用户 2026-12-05 定）。
 */
function createConversionFollowUps(
  session: CanvasDocumentSession,
  port: CanvasDocumentConversionPort,
  state: ConversionState,
  showNotice: (notice: CanvasConversionNotice | null) => void
) {
  return {
    /** 只撤那一次转换：之后又有别的改动时画布会拒绝，不会撤掉别的东西。 */
    async undo() {
      const notice = state.notice.value;
      if (notice?.kind !== 'saved') return;
      await session.undo('undo', { expectedActionId: notice.actionId });
      showNotice({ kind: 'restored', name: notice.name, documentId: notice.documentId });
    },
    askRemoveDocument() {
      const notice = state.notice.value;
      if (notice?.kind !== 'restored') return;
      state.setDeleteTarget({ name: notice.name, documentId: notice.documentId });
    },
    cancelRemoveDocument: () => state.setDeleteTarget(null),
    async removeDocument() {
      const target = state.deleteTarget.value;
      if (!target) return;
      state.setDeleteTarget(null);
      await port.deleteDocument(target.documentId);
      showNotice({ kind: 'deleted', name: target.name });
    },
  };
}

/**
 * 文字卡“保存为文档”：先在宿主建一篇带正文的 Markdown 文档，再把卡原地换成指向它的文档卡。
 * 两步不在同一事务里，所以卡没换成时把刚建的文档删掉，用户改完再存不会多出一篇。
 */
export function createCanvasDocumentConversion(
  session: CanvasDocumentSession,
  port: CanvasDocumentConversionPort
) {
  const state = createCanvasDocumentConversionState();
  const noticeTimer = createTimer();
  let generation = 0;
  const showNotice = (notice: CanvasConversionNotice | null) => {
    noticeTimer.cancel();
    state.setNotice(notice);
    if (notice) noticeTimer.start(() => state.setNotice(null), NOTICE_DURATION_MS);
  };
  const readTextCard = (id: CanvasCardId): CanvasTextCard | null => {
    const element = session.state.snapshot.value?.elements.find(item => item.id === id);
    return element?.type === 'text' ? element : null;
  };
  const requireProject = () => {
    const projectId = port.readProjectId();
    if (!projectId) throw new CanvasUserError(canvasText('canvas.error.projectMissing'));
    return projectId;
  };
  const requireConvertible = (card: CanvasTextCard) => {
    const block = readCanvasConversionBlock(card);
    if (block) throw new CanvasUserError(canvasText(`canvas.convert.blocked.${block}`));
  };
  return {
    state,
    async open(card: CanvasTextCard) {
      requireConvertible(card);
      const projectId = requireProject(),
        documentId = requireWritableCanvas(session.state.snapshot.value).documentId;
      const token = ++generation;
      state.show(
        card.id,
        suggestCanvasDocumentTitle(card.data.content) || canvasText('canvas.convert.untitled')
      );
      try {
        const listed = await port.listFolders({ projectId, documentId });
        if (token === generation)
          state.installFolders(
            canvasFolderChoices(listed.folders, canvasText('canvas.convert.root')),
            listed.documentParentId
          );
      } catch (error) {
        if (token === generation) state.fail(canvasUserMessage(error));
      }
    },
    setName: state.setName,
    setFolder: state.setFolder,
    cancel() {
      generation++;
      state.close();
    },
    async submit() {
      const id = state.cardId.value;
      // 保存进行中再点（双击、回车连按）不发第二次：一次请求只产生一篇文档。
      if (!id || state.saving.value) return;
      // 与宿主写入同一条规则：先得到最终文件名，判空和完成提示才与实际建出的文档一致。
      const name = normalizeWorkspaceNodeName(state.name.value);
      if (!name) return state.fail(canvasText('canvas.convert.nameRequired'));
      // 每次都按画布最新内容取正文与版本：面板开着时卡可能被改过。
      const card = readTextCard(id);
      if (!card) return state.fail(canvasText('canvas.convert.missing'));
      let created: string | null = null;
      try {
        requireConvertible(card);
        const projectId = requireProject();
        state.startSaving();
        created = await port.createDocument({
          projectId,
          parentId: state.folderId.value,
          name,
          markdown: port.toMarkdown(card.data.content),
        });
        // 送达未知时这一步不会失败，而是等用户在状态区点“重试确认”后才有结果，面板一直停在保存中。
        const result = await session.commit([
          {
            op: 'convertToDocument',
            id: card.id,
            baseRevision: card.revision,
            documentId: created,
          },
        ]);
        state.close();
        showNotice({ kind: 'saved', name, documentId: created, actionId: result.requestId });
      } catch (error) {
        // 画布在等确认时被关掉：卡可能已经换成文档卡，删掉文档会让它指向一篇已删除的文档，所以留着。
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        if (created)
          await port
            .deleteDocument(created)
            .catch(cleanup =>
              console.warn('[Canvas] 转换失败后删除新文档未成功', created, cleanup)
            );
        state.fail(conversionFailureMessage(error));
      }
    },
    ...createConversionFollowUps(session, port, state, showNotice),
    dismiss: () => showNotice(null),
    dispose() {
      generation++;
      noticeTimer.cancel();
    },
  };
}
export type CanvasDocumentConversion = ReturnType<typeof createCanvasDocumentConversion>;
