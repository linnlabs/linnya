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

defineProps<{
  code: Editor
  failure: EditorMessageKey | null
  discard: () => void
  onKey: (event: KeyboardEvent) => void
}>()
const { editorMessage } = useEditorLocalization()
</script>

<style>
[data-node-type="htmlBlock"]:has(> .html-source-editor) > .markdown-workspace-html { display: none; }
/* 单语言的源码框没有语言菜单，悬停时也要保留 HTML 标签。 */
.html-source-editor .code-block-outer:hover .language-display { opacity: 1; }
.html-source-editor .text-file-editor-control { outline: none; }
.html-source-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-top: var(--space-1);
  color: var(--color-error-text);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
</style>
