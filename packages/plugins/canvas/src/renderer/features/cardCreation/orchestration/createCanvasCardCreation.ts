import {
  CanvasCardIdSchema,
  type CanvasCard,
  type CanvasCardId,
  type CanvasPoint,
} from '@plugin/canvas/shared';
import { requireWritableCanvas, type CanvasDocumentSession } from '../../canvasDocument';
import type { CanvasCardCreationPort, CanvasPreparedImage } from '../definitions/cardCreation';
import { createCanvasDocumentPickerState } from '../store/createCanvasDocumentPickerState';
import { readImageFile } from '../functions/readImageFile';
import { buildCanvasImageCards, canvasImageCardsSize } from '../functions/buildCanvasImageCards';
import type { CanvasSize } from '../../../definitions/canvasPlacement';

/** 工具条或文档选择器新建的文档卡默认尺寸。 */
const CANVAS_DOCUMENT_CARD_SIZE = { width: 320, height: 240 } as const;
import { findCanvasInsertionPoint } from '../../../functions/findCanvasInsertionPoint';
import { canvasText, canvasUserMessage, CanvasUserError } from '../../localization';
/**
 * place：没有指定落点（工具条入口）时，按新卡尺寸向页面要视口中心附近的空地；
 * 右键菜单、拖放、粘贴给了落点的，仍放在落点（只避开同一点已有的卡）。
 */
export function createCanvasCardCreation(
  session: CanvasDocumentSession,
  port: CanvasCardCreationPort,
  place: (size: CanvasSize) => CanvasPoint,
  select: (ids: readonly CanvasCardId[]) => Promise<void>
) {
  const picker = createCanvasDocumentPickerState();
  const controller = new AbortController();
  let generation = 0;
  let pickerPoint: CanvasPoint | null = null;
  const documentId = () => requireWritableCanvas(session.state.snapshot.value).documentId;
  const existingCards = () =>
    session.state.snapshot.value?.elements.filter(
      (element): element is CanvasCard => element.type !== 'edge'
    ) ?? [];
  const nextPoint = (anchor: CanvasPoint) => findCanvasInsertionPoint(anchor, existingCards());
  const query = async (keyword: string) => {
    const token = ++generation;
    picker.start();
    try {
      // 画布不能把自己放进自己：候选里去掉当前画布。
      const self = documentId(),
        candidates = await port.queryDocuments(keyword);
      if (!controller.signal.aborted && token === generation)
        picker.install(candidates.filter(candidate => candidate.documentId !== self));
    } catch (error) {
      if (token === generation) picker.fail(canvasUserMessage(error));
    }
  };
  return {
    picker,
    query,
    async showDocuments(point?: CanvasPoint) {
      documentId();
      pickerPoint = point ?? null;
      picker.show();
      await query('');
    },
    /** 文档拖到画布上松手后卡片的外框；拖动中的落点提示与 addDocument 用同一算法，提示在哪卡就落在哪。 */
    documentDropRect(point: CanvasPoint) {
      return { ...nextPoint(point), ...CANVAS_DOCUMENT_CARD_SIZE };
    },
    async addDocument(targetId: string, point = pickerPoint) {
      // 与选择器去掉当前画布同一条规则；拖放途中读不到被拖的是哪一篇，到松手才能拦下。
      if (targetId === documentId())
        throw new CanvasUserError(canvasText('canvas.input.drop.self'));
      const target = point ? nextPoint(point) : place(CANVAS_DOCUMENT_CARD_SIZE);
      const result = await session.commit([
        {
          op: 'addDocument',
          ref: '$document',
          ...CANVAS_DOCUMENT_CARD_SIZE,
          x: target.x,
          y: target.y,
          data: { documentId: targetId },
        },
      ]);
      const id = result.refs.$document;
      if (id) await select([CanvasCardIdSchema.parse(id)]);
      picker.close();
    },
    async importFiles(files: readonly File[], point?: CanvasPoint) {
      const sourceId = documentId(),
        images: CanvasPreparedImage[] = [];
      for (const file of files) {
        const bytesBase64 = await readImageFile(file, controller.signal);
        const image = await port.prepareImage(sourceId, bytesBase64);
        controller.signal.throwIfAborted();
        images.push({
          assetId: image.assetId,
          displayWidth: image.displayWidth,
          displayHeight: image.displayHeight,
        });
      }
      if (!images.length) return;
      if (documentId() !== sourceId)
        throw new DOMException(canvasText('canvas.input.image.sourceClosed'), 'AbortError');
      // 所有图片完成准备后一次建立卡片/归属/撤销记录；第二张失败不会留下半批。
      const origin = point ? nextPoint(point) : place(canvasImageCardsSize(images));
      const result = await session.commit(buildCanvasImageCards(images, origin));
      const ids = images.flatMap((_image, index) => {
        const id = result.refs[`$image${index}`];
        return id ? [CanvasCardIdSchema.parse(id)] : [];
      });
      if (ids.length) await select(ids);
    },
    prepare: async (file: File) =>
      port.prepareImage(documentId(), await readImageFile(file, controller.signal)),
    dispose() {
      generation += 1;
      controller.abort();
    },
  };
}
