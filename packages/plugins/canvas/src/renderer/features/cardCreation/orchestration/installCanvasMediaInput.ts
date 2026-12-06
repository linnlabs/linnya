import type { CanvasPoint } from '@plugin/canvas/shared';
import type { CanvasTreeDropHint } from '../definitions/cardCreation';
import type { EmbeddedMarkdownInsertion } from '@plugin/renderer/embeddedMarkdownEditor';
import type { CanvasCardContent } from '../../cardMedia';
import { WORKSPACE_TREE_DRAG_TYPES } from '@plugin/renderer/workspaceRuntime';
import { canvasText, CanvasUserError } from '../../localization';
import type { createCanvasCardCreation } from './createCanvasCardCreation';

/** 宿主文件树拖动时放进 dataTransfer 的类型名由 Host 合同给出：条目 id，以及文件夹多带的标记。 */
const { itemId: TREE_ITEM, folder: TREE_FOLDER } = WORKSPACE_TREE_DRAG_TYPES;

export function installCanvasMediaInput(options: {
  readonly stage: HTMLElement;
  readonly editor: HTMLElement;
  readonly creation: ReturnType<typeof createCanvasCardCreation>;
  readonly content: CanvasCardContent;
  readonly captureInsertion: () => EmbeddedMarkdownInsertion;
  readonly worldPoint: (point: CanvasPoint) => CanvasPoint;
  readonly report: (error: unknown) => void;
  readonly clearFailure: () => void;
  readonly canWrite: () => boolean;
  readonly hint: (hint: CanvasTreeDropHint | null) => void;
}) {
  const inline = async (files: readonly File[]) => {
    const insertion = options.captureInsertion();
    const assetIds: string[] = [];
    try {
      for (const file of files) {
        const asset = await options.creation.prepare(file);
        await options.content.stageImage(asset);
        assetIds.push(asset.assetId);
      }
      if (
        !insertion.insert({
          type: 'doc',
          content: assetIds.map(assetId => ({
            type: 'image',
            attrs: { assetId, src: `asset:${assetId}`, alt: '', title: null },
          })),
        })
      )
        throw new CanvasUserError(canvasText('canvas.input.image.editorClosed'));
    } finally {
      insertion.cancel();
      options.content.releaseStagedImages(assetIds);
    }
  };
  const paste = (event: ClipboardEvent) => {
    // 每次粘贴都经过这里；上次的失败不能留到这次的结果上。
    options.clearFailure();
    const files = Array.from(event.clipboardData?.files ?? []).filter(file =>
      file.type.startsWith('image/')
    );
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (!options.canWrite()) {
      options.report(new CanvasUserError(canvasText('canvas.input.image.readonly')));
      return;
    }
    void (
      event.currentTarget === options.editor ? inline(files) : options.creation.importFiles(files)
    ).catch(options.report);
  };
  const local = (event: DragEvent) => {
    const rect = options.stage.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const dragover = (event: DragEvent) => {
    const types = event.dataTransfer?.types ?? [];
    if (types.includes(TREE_FOLDER)) {
      // 不 preventDefault：浏览器显示“不能放”的光标，松手也不会触发 drop。
      options.hint({ kind: 'folder', point: local(event) });
      return;
    }
    if (types.includes(TREE_ITEM) && options.canWrite())
      options.hint({
        kind: 'document',
        rect: options.creation.documentDropRect(options.worldPoint(local(event))),
      });
    if (types.some(type => type === TREE_ITEM || type === 'Files')) event.preventDefault();
  };
  const dragleave = (event: DragEvent) => {
    if (!(event.relatedTarget instanceof Node && options.stage.contains(event.relatedTarget)))
      options.hint(null);
  };
  const drop = (event: DragEvent) => {
    options.hint(null);
    if (!event.dataTransfer) return;
    const id = event.dataTransfer.getData(TREE_ITEM);
    const files = Array.from(event.dataTransfer.files).filter(file =>
      file.type.startsWith('image/')
    );
    if (!id && !files.length) return;
    event.preventDefault();
    if (!options.canWrite()) {
      options.report(new CanvasUserError(canvasText('canvas.input.drop.readonly')));
      return;
    }
    const rect = options.stage.getBoundingClientRect(),
      point = options.worldPoint({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    void (
      id ? options.creation.addDocument(id, point) : options.creation.importFiles(files, point)
    ).catch(options.report);
  };
  options.stage.addEventListener('paste', paste, true);
  options.editor.addEventListener('paste', paste, true);
  options.stage.addEventListener('dragover', dragover);
  options.stage.addEventListener('dragleave', dragleave);
  options.stage.addEventListener('drop', drop);
  return () => {
    options.stage.removeEventListener('dragleave', dragleave);
    options.stage.removeEventListener('paste', paste, true);
    options.editor.removeEventListener('paste', paste, true);
    options.stage.removeEventListener('dragover', dragover);
    options.stage.removeEventListener('drop', drop);
  };
}
