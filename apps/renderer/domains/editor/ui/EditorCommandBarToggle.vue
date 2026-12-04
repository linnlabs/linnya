<template>
  <IconButton
    class="editor-command-bar-toggle"
    size="sm"
    variant="ghost"
    :label="editorMessage('editor.menu.expand')"
    :aria-expanded="false"
    @click="expandMenuBar"
  >
    <TextFontIcon />
  </IconButton>
</template>

<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { TextFontIcon } from '@linnya/renderer-ui/icons';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
import { useEditorLocalization } from './useEditorLocalization';

const editorDocumentSettings = useEditorDocumentSettingsStore();
const { editorMessage } = useEditorLocalization();

function expandMenuBar(): void {
  editorDocumentSettings.setMenuBarVisible(true);
}
</script>
