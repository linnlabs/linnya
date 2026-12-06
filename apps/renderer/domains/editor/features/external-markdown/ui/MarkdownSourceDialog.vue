<template>
  <Modal
    :is-visible="state.visible"
    :title="editorMessage('editor.markdownSource.title')"
    width="600px"
    max-height="640px"
    @close="closeMarkdownSourceDialog"
  >
    <div v-if="state.summary" class="markdown-source">
      <p class="markdown-source__lead">{{ editorMessage('editor.markdownSource.lead', { count: state.summary.blocks }) }}</p>
      <pre class="markdown-source__text">{{ state.markdown }}</pre>
      <ul v-if="notes.length > 0" class="markdown-source__notes">
        <li v-for="note in notes" :key="note">{{ note }}</li>
      </ul>
    </div>
    <template #footer>
      <div class="markdown-source__footer">
        <ActionButtons
          :primary-action-text="editorMessage('editor.markdownSource.copy')"
          :secondary-action-text="editorMessage('editor.markdownSource.close')"
          @primary-click="copyMarkdown"
          @secondary-click="closeMarkdownSourceDialog"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ActionButtons, Modal } from '@linnya/renderer-ui'
import { useNotificationStore } from '@/app/notification'
import { useEditorLocalization } from '../../../ui/useEditorLocalization'
import { closeMarkdownSourceDialog, markdownSourceDialogState as state } from '../store/markdownSourceDialogStore'
import { readMarkdownSourceNotes } from '../functions/readMarkdownSourceNotes'

const { editorMessage } = useEditorLocalization()
const notes = computed(() => (state.summary ? readMarkdownSourceNotes(state.summary, editorMessage) : []))

async function copyMarkdown(): Promise<void> {
  const notification = useNotificationStore()
  try {
    // 弹窗里的“复制”只给纯文字，与复制到外部应用时的 text/plain 相同。
    await navigator.clipboard.writeText(state.markdown)
    notification.show(editorMessage('editor.markdownSource.copied'), 'success')
    closeMarkdownSourceDialog()
  } catch (error) {
    console.error('[MarkdownSource] 写入剪贴板失败', error)
    notification.show(editorMessage('editor.markdownSource.copyFailed'), 'error')
  }
}
</script>
