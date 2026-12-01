<template>
  <IconButton
    class="editor-command-bar-toggle"
    size="sm"
    variant="ghost"
    :label="editorMessage('editor.menu.expand')"
    :aria-expanded="false"
    @click="expandMenuBar"
  >
    <!-- 临时用文字“Aa”代替 FormatBarIcon（W-0753 待设计）；滑杆图标像“设置”，不再使用。 -->
    <span class="editor-command-bar-toggle__glyph" aria-hidden="true">Aa</span>
  </IconButton>
</template>

<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
import { useEditorLocalization } from './useEditorLocalization';

const editorDocumentSettings = useEditorDocumentSettingsStore();
const { editorMessage } = useEditorLocalization();

function expandMenuBar(): void {
  editorDocumentSettings.setMenuBarVisible(true);
}
</script>
