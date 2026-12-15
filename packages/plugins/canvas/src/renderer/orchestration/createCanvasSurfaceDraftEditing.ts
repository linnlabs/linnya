import { JsonValueSchema } from '@app/schemas';
import type { EmbeddedMarkdownEditor } from '@plugin/renderer/embeddedMarkdownEditor';
import { createCanvasPlainTextDocument } from '@plugin/canvas/shared';
import { createCanvasCardMovement } from '../features/elementEditing';
import { createCanvasTextCreation } from '../features/textCreation';

import type { CanvasSurfaceDraftEditingOptions } from './definitions/canvasSurfaceComposition';
import { canvasText, CanvasUserError } from '../features/localization';

/** 按需创建嵌入式编辑器：纯浏览画布不实例化隐藏 Tiptap，进入编辑或新建文字卡时再挂载。 */
function createLazyCanvasEditor(create: () => EmbeddedMarkdownEditor): EmbeddedMarkdownEditor {
  let instance: EmbeddedMarkdownEditor | null = null;
  let editableState = true;
  let destroyed = false;
  const ensure = (): EmbeddedMarkdownEditor | null => {
    if (destroyed) return null;
    if (!instance) {
      instance = create();
      instance.setEditable(editableState);
    }
    return instance;
  };
  return {
    readContent() {
      return instance
        ? instance.readContent()
        : JsonValueSchema.parse(createCanvasPlainTextDocument(''));
    },
    readMarkdown() {
      return instance ? instance.readMarkdown() : '';
    },
    replaceContent(content) {
      ensure()?.replaceContent(content);
    },
    insertContent(content) {
      ensure()?.insertContent(content);
    },
    captureInsertion(point) {
      return ensure()?.captureInsertion(point) ?? { insert: () => false, cancel: () => undefined };
    },
    setEditable(next) {
      editableState = next;
      instance?.setEditable(next);
    },
    focus() {
      ensure()?.focus();
    },
    destroy() {
      destroyed = true;
      instance?.destroy();
      instance = null;
    },
  };
}

/** 正文编辑、创建草稿和位移提交共享同一个保存边界。 */
export function createCanvasSurfaceDraftEditing({
  options,
  ports,
  base,
  rendering,
  readViewport,
}: CanvasSurfaceDraftEditingOptions) {
  const { session, layout, editor, selection, report, dragging } = base;
  const { kernel, navigate } = rendering;
  let selectCreatedOnFinish = false;
  const editable = createLazyCanvasEditor(() =>
    ports.createEditor({
      element: options.editorHost,
      content: JsonValueSchema.parse(createCanvasPlainTextDocument('')),
      label: canvasText('canvas.a11y.textEditor'),
      resolveImageSource: ports.resolveImageSource,
      onError: report,
      onNavigate: navigate,
      onUpdate: content => {
        try {
          if (creation.state.draft.value) creation.update(content);
          else editor.update(content);
          setDirty();
        } catch (failure) {
          report(failure);
        }
      },
      onBlur: () => {
        void save(true, false).then(setDirty).catch(report);
      },
    })
  );
  const creation = createCanvasTextCreation(
    session,
    async (id, continueEditing, readRemaining, historyGroupId) => {
      if (continueEditing || selectCreatedOnFinish) {
        selection.select([id]);
        kernel.setSelection([id]);
      }
      if (creation.state.draft.value?.arrangement) readViewport().reveal(id);
      if (continueEditing) {
        await editor.open(id, historyGroupId);
        const remaining = readRemaining();
        if (remaining) {
          editor.update(JsonValueSchema.parse(remaining));
          editor.measure(creation.state.draft.value?.height ?? 64);
        }
      }
    },
    (operations, historyGroupId, arrangement) => {
      if (!arrangement) return session.commit(operations, historyGroupId);
      if (!layout) throw new CanvasUserError(canvasText('canvas.error.noLayoutPort'));
      return layout.run(arrangement, operations, historyGroupId);
    }
  );
  const setDirty = () => {
    const draft = editor.state.draft.value;
    ports.markDirty(
      creation.hasContent() || Boolean(draft && draft.editSequence !== draft.savedSequence)
    );
  };
  const save = async (final: boolean, selectCreated = false) => {
    if (selectCreated) selectCreatedOnFinish = true;
    try {
      if (!(await creation.save(final))) return false;
      const saved = await editor.save(final);
      setDirty();
      return saved;
    } finally {
      if (final) selectCreatedOnFinish = false;
    }
  };
  const movement = createCanvasCardMovement(session, async ids => {
    kernel.clearDragPreview();
    await dragging.set(ids, false);
  });
  const finish = async (selectCreated = false) => {
    await movement.flush();
    return save(true, selectCreated);
  };
  return { editable, creation, setDirty, save, movement, finish };
}
