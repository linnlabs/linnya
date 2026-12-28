import { Extension } from '@tiptap/core';
import { handleAnnotationCreate } from '../keyboard/AnnotationKeys';
import { ANNOTATION_CREATE_KEYS } from '../definitions/annotationShortcut';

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
      handler: ({ event, editor }) => handleAnnotationCreate({ event, editor }),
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