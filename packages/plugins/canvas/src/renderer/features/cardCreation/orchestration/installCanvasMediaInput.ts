import type { CanvasPoint } from '@plugin/canvas/shared';
import type { CanvasTreeDropHint } from '../definitions/cardCreation';
import type {
  EmbeddedMarkdownClientPoint,
  EmbeddedMarkdownInsertion,
} from '@plugin/renderer/embeddedMarkdownEditor';
import type { CanvasCardContent } from '../../cardMedia';
import { WORKSPACE_TREE_DRAG_TYPES } from '@plugin/renderer/workspaceRuntime';
import { canvasText, CanvasUserError } from '../../localization';
import type { createCanvasCardCreation } from './createCanvasCardCreation';

/** 宿主文件树拖动时放进 dataTransfer 的类型名由 Host 合同给出：条目 id，以及文件夹多带的标记。 */
const { itemId: TREE_ITEM, folder: TREE_FOLDER } = WORKSPACE_TREE_DRAG_TYPES;
const IGNORED_DROP_SELECTOR = '.canvas-search-panel, .canvas-context-menu';

function readImageFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter(file => file.type.startsWith('image/'));
}

function isCanvasDragTypes(types: readonly string[]): boolean {
  return types.some(type => type === TREE_ITEM || type === TREE_FOLDER || type === 'Files');
}

function isIgnoredDropTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(IGNORED_DROP_SELECTOR));
}

function isActiveEditorTarget(editor: HTMLElement, target: EventTarget | null): boolean {
  return target instanceof Node && editor.contains(target) && editor.style.display !== 'none';
}

interface CanvasMediaInputOptions {
  /** 画布根容器（涵盖 stage 与编辑浮层、文档详情、分区标题等兄弟叠层）；缺省回退 stage。 */
  readonly surface?: HTMLElement;
  readonly stage: HTMLElement;
  readonly editor: HTMLElement;
  readonly creation: ReturnType<typeof createCanvasCardCreation>;
  readonly content: CanvasCardContent;
  readonly captureInsertion: (point?: EmbeddedMarkdownClientPoint) => EmbeddedMarkdownInsertion;
  readonly worldPoint: (point: CanvasPoint) => CanvasPoint;
  readonly report: (error: unknown) => void;
  readonly clearFailure: () => void;
  readonly canWrite: () => boolean;
  readonly hint: (hint: CanvasTreeDropHint | null) => void;
  /** 菜单触发粘贴时关闭菜单前记下的右键落点；只消费一次。 */
  readonly takeTriggeredPastePoint?: () => CanvasPoint | null;
}

async function insertInlineImages(
  options: CanvasMediaInputOptions,
  files: readonly File[],
  point?: EmbeddedMarkdownClientPoint
) {
  const insertion = options.captureInsertion(point);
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
}

function stageLocalPoint(stage: HTMLElement, event: DragEvent): CanvasPoint {
  const rect = stage.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function handleMediaPaste(options: CanvasMediaInputOptions, event: ClipboardEvent) {
  // 每次粘贴都经过这里；上次的失败不能留到这次的结果上。
  options.clearFailure();
  const files = readImageFiles(event.clipboardData?.files);
  if (!files.length) return;
  event.preventDefault();
  event.stopPropagation();
  if (!options.canWrite()) {
    options.report(new CanvasUserError(canvasText('canvas.input.image.readonly')));
    return;
  }
  const triggeredPoint = options.takeTriggeredPastePoint?.() ?? undefined;
  void (
    event.currentTarget === options.editor
      ? insertInlineImages(options, files)
      : options.creation.importFiles(files, triggeredPoint)
  ).catch(options.report);
}

function handleMediaDragOver(options: CanvasMediaInputOptions, event: DragEvent) {
  if (isIgnoredDropTarget(event.target)) return;
  const types = event.dataTransfer?.types ?? [];
  if (!isCanvasDragTypes(types)) return;
  if (types.includes(TREE_FOLDER)) {
    // 不 preventDefault：浏览器显示“不能放”的光标，松手也不会触发 drop。
    options.hint({ kind: 'folder', point: stageLocalPoint(options.stage, event) });
    return;
  }
  if (types.includes(TREE_ITEM)) {
    if (options.canWrite())
      options.hint({
        kind: 'document',
        rect: options.creation.documentDropRect(
          options.worldPoint(stageLocalPoint(options.stage, event))
        ),
      });
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  // 外部文件拖入：在捕获阶段阻止 ProseMirror/输入框抢走拖放，同时放行编辑器内部拖图。
  options.hint(null);
  event.preventDefault();
  event.stopPropagation();
}

function handleMediaDrop(options: CanvasMediaInputOptions, event: DragEvent) {
  options.hint(null);
  if (isIgnoredDropTarget(event.target) || !event.dataTransfer) return;
  const id = event.dataTransfer.getData(TREE_ITEM);
  const rawFiles = Array.from(event.dataTransfer.files);
  if (!id && !rawFiles.length) return;
  event.preventDefault();
  event.stopPropagation();
  options.clearFailure();
  if (id) {
    if (!options.canWrite()) {
      options.report(new CanvasUserError(canvasText('canvas.input.drop.readonly')));
      return;
    }
    const point = options.worldPoint(stageLocalPoint(options.stage, event));
    void options.creation.addDocument(id, point).catch(options.report);
    return;
  }
  const imageFiles = readImageFiles(event.dataTransfer.files);
  if (!imageFiles.length) return;
  if (isActiveEditorTarget(options.editor, event.target)) {
    if (!options.canWrite()) {
      options.report(new CanvasUserError(canvasText('canvas.input.image.readonly')));
      return;
    }
    void insertInlineImages(options, imageFiles, {
      clientX: event.clientX,
      clientY: event.clientY,
    }).catch(options.report);
    return;
  }
  if (!options.canWrite()) {
    options.report(new CanvasUserError(canvasText('canvas.input.drop.readonly')));
    return;
  }
  const point = options.worldPoint(stageLocalPoint(options.stage, event));
  void options.creation.importFiles(imageFiles, point).catch(options.report);
}

export function installCanvasMediaInput(options: CanvasMediaInputOptions) {
  const dropSurface = options.surface ?? options.stage;
  const dropTargets = dropSurface.contains(options.editor)
    ? [dropSurface]
    : [dropSurface, options.editor];
  const paste = (event: ClipboardEvent) => handleMediaPaste(options, event);
  const dragover = (event: DragEvent) => handleMediaDragOver(options, event);
  const dragleave = (event: DragEvent) => {
    const related = event.relatedTarget;
    if (!(related instanceof Node && dropTargets.some(target => target.contains(related))))
      options.hint(null);
  };
  const drop = (event: DragEvent) => handleMediaDrop(options, event);

  options.stage.addEventListener('paste', paste, true);
  options.editor.addEventListener('paste', paste, true);
  for (const target of dropTargets) {
    target.addEventListener('dragover', dragover, true);
    target.addEventListener('dragleave', dragleave);
    target.addEventListener('drop', drop, true);
  }
  return () => {
    options.stage.removeEventListener('paste', paste, true);
    options.editor.removeEventListener('paste', paste, true);
    for (const target of dropTargets) {
      target.removeEventListener('dragover', dragover, true);
      target.removeEventListener('dragleave', dragleave);
      target.removeEventListener('drop', drop, true);
    }
  };
}
