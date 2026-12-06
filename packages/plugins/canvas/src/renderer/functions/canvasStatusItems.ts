import type { CanvasStatusItem } from '../features/canvasChrome';
import { canvasText } from '../features/localization';
import type { CanvasDocumentConversion } from '../features/documentConversion';
import type { createCanvasSurface } from '../orchestration/createCanvasSurface';

type CanvasSurface = Awaited<ReturnType<typeof createCanvasSurface>>;
interface CanvasStatusInput {
  readonly surface: CanvasSurface | null;
  readonly error: string | null;
  readonly saving: boolean;
  readonly run: (action: () => Promise<unknown> | undefined) => Promise<void>;
  readonly discard: () => void;
  readonly conversion: CanvasDocumentConversion | null;
}

/** “保存为文档”之后的结果：保存成功可撤销，撤销后可删除留下的文档。 */
function conversionItem(
  conversion: CanvasDocumentConversion,
  run: CanvasStatusInput['run']
): CanvasStatusItem | null {
  const notice = conversion.state.notice.value;
  if (!notice) return null;
  const name = { name: notice.name };
  if (notice.kind === 'saved')
    return {
      id: 'conversion',
      text: canvasText('canvas.convert.saved', name),
      tone: 'neutral',
      actions: [{ label: canvasText('canvas.convert.undo'), run: () => void run(conversion.undo) }],
    };
  if (notice.kind === 'restored')
    return {
      id: 'conversion',
      text: canvasText('canvas.convert.restored', name),
      tone: 'neutral',
      actions: [
        {
          label: canvasText('canvas.convert.deleteDocument'),
          run: conversion.askRemoveDocument,
        },
      ],
    };
  return { id: 'conversion', text: canvasText('canvas.convert.deleted', name), tone: 'neutral' };
}

/** 不带操作的说明：文档完整性、GPU 渲染状态，以及正在编辑的卡没能生成精确预览。 */
function noticeItems(surface: CanvasSurface): CanvasStatusItem[] {
  const items: CanvasStatusItem[] = [];
  const integrity = surface.integrityNotice.value,
    render = surface.renderNotice.value,
    unavailable = surface.previewUnavailableId.value;
  if (integrity) items.push({ id: 'integrity', text: integrity, tone: 'neutral' });
  if (render) items.push({ id: 'render', text: render, tone: 'neutral' });
  // 预览失败只在那张卡的正文编辑器开着时说明；编辑结束或换到别的卡，提示随之消失。
  if (unavailable && surface.editor.state.draft.value?.elementId === unavailable)
    items.push({
      id: 'preview',
      text: canvasText('canvas.render.previewUnavailable'),
      tone: 'neutral',
    });
  return items;
}

/** 把画布各处的进度、提示与错误投影成一列状态，顺序即显示顺序（上到下）。 */
export function canvasStatusItems(input: CanvasStatusInput): readonly CanvasStatusItem[] {
  const { surface, error, saving, run } = input,
    items: CanvasStatusItem[] = [];
  const layout = surface?.layout;
  if (layout?.state.busy.value)
    items.push({
      id: 'layout-busy',
      text: canvasText('canvas.status.layoutBusy'),
      tone: 'neutral',
      actions: [
        {
          label: canvasText('canvas.status.cancelLayout'),
          run: () => void run(() => layout.cancel()),
        },
      ],
    });
  else if (layout?.state.diagnostics.value.length)
    items.push({
      id: 'layout-diagnostics',
      text: layout.state.diagnostics.value
        .map(item => item.message)
        .join(canvasText('canvas.list.separator')),
      tone: 'neutral',
    });
  if (layout?.state.treeKeyboard.value)
    items.push({
      id: 'tree-keyboard',
      text: canvasText('canvas.status.treeKeyboard'),
      tone: 'neutral',
      actions: [
        {
          label: canvasText('canvas.status.close'),
          run: () => layout.state.setTreeKeyboard(false),
        },
      ],
    });
  if (surface) items.push(...noticeItems(surface));
  const converted = input.conversion && conversionItem(input.conversion, run);
  if (converted) items.push(converted);
  const delivery = surface?.session.deliveryNotice.value;
  if (error)
    items.push({
      id: 'error',
      text: error,
      tone: 'error',
      actions: surface?.hasDraft.value
        ? [
            {
              label: canvasText('canvas.status.useSaved'),
              disabled: saving || Boolean(delivery),
              run: input.discard,
            },
          ]
        : [],
    });
  if (delivery && surface)
    items.push({
      id: 'delivery',
      text: delivery,
      tone: 'error',
      actions: [
        {
          label: canvasText('canvas.status.retryConfirm'),
          run: () => void run(() => surface.session.retryDelivery()),
        },
      ],
    });
  else if (!surface && !error)
    items.push({ id: 'opening', text: canvasText('canvas.status.opening'), tone: 'neutral' });

  return items;
}
