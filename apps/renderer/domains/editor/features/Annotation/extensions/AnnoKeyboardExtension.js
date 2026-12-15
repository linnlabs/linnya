import { Extension } from '@tiptap/core';
import { handleAnnotationCreate } from '../keyboard/AnnotationKeys';
import { ANNOTATION_CREATE_KEYS } from '../definitions/annotationShortcut';
import { PositionUtils } from '../../../extensions/position/PositionUtils';
// import { useAnnotationStore } from '../useAnnotationStore'; // AnnotationStore 会从 editor 实例获取

const HANDLE_ANNOTATION_CREATE_ID = Symbol.for('annotationCreateKeyHandler');

export const AnnotationKeyboardExtension = Extension.create({
  name: 'annotationKeyboardExtension',

  onCreate() {
    if (!this.editor.storage.keyboardRegistry) {
      console.error('[AnnotationKeyboardExtension] KeyboardRegistry not found on editor.storage. Cannot register annotation keyboard handlers.');
      return;
    }

    this.editor.storage.keyboardRegistry.register({
      keys: [...ANNOTATION_CREATE_KEYS],
      handler: (context) => {
        const posUtils = new PositionUtils(context.editor);
        return handleAnnotationCreate({
          view: context.view, // handleAnnotationCreate 实际上不需要 view
          event: context.event,
          $cursor: context.state.selection.$cursor,
          editor: context.editor, // 传递 editor 实例
          // 传递实例化后的工具或 store，或者适配 handleAnnotationCreate
          getPosUtils: () => posUtils, 
          debugLog: (...args) => { if (/* dev_flag */ false) console.debug('[AnnoKeyboardExtension->handleAnnotationCreate]', ...args); },
        });
      },
      phase: 'normal', 
      priority: 0, 
      id: HANDLE_ANNOTATION_CREATE_ID,
    });
  },

  onDestroy() {
    if (this.editor.storage.keyboardRegistry) {
      this.editor.storage.keyboardRegistry.unregister(HANDLE_ANNOTATION_CREATE_ID);
    }
  },
});

export default AnnotationKeyboardExtension; 