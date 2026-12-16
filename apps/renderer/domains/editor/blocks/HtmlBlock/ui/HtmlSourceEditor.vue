<template>
  <div class="html-source-editor" contenteditable="false" @keydown.stop="onKey" @mousedown.stop @click.stop>
    <EditorContent :editor="code" />
    <div v-if="failure" class="html-source-error" role="alert">
      <span>{{ editorMessage(failure) }}</span>
      <BaseButton variant="plain" size="sm" @click="discard">{{ editorMessage('editor.htmlBlock.discard') }}</BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { EditorContent, type Editor } from '@tiptap/vue-3'
import { BaseButton } from '@linnya/renderer-ui'
import type { EditorMessageKey } from '../../../definitions/editorMessages'
import { useEditorLocalization } from '../../../ui/useEditorLocalization'

import '../styles/HtmlSourceEditor.css'

defineProps<{
  code: Editor
  failure: EditorMessageKey | null
  discard: () => void
  onKey: (event: KeyboardEvent) => void
}>()
const { editorMessage } = useEditorLocalization()
</script>
