<template>
  <Modal
    :is-visible="state.visible"
    :title="editorMessage('editor.noteExtraction.title')"
    width="480px"
    @close="editorNoteExtraction.cancel()"
  >
    <div v-if="state.preview" class="note-extraction" @keydown="submitOnEnter">
      <p class="note-extraction__lead">{{ lead }}</p>
      <p v-if="state.notice" class="note-extraction__notice" role="status">{{ state.notice }}</p>
      <label class="note-extraction__field">
        <span class="note-extraction__label">{{ editorMessage('editor.noteExtraction.name') }}</span>
        <CustomTextInput
          ref="nameInput"
          :model-value="state.name"
          :aria-label="editorMessage('editor.noteExtraction.name')"
          :disabled="state.saving"
          @update:model-value="setNoteExtractionName"
        />
      </label>
      <div class="note-extraction__field">
        <span class="note-extraction__label">{{ editorMessage('editor.noteExtraction.folder') }}</span>
        <CustomSelect
          :model-value="state.folderId"
          :options="folderOptions"
          :disabled="state.saving"
          :trigger-aria-label="editorMessage('editor.noteExtraction.folder')"
          option-label-overflow="ellipsis"
          options-max-height="240px"
          show-selected-checkmark
          use-portal-to-body
          @update:model-value="setNoteExtractionFolder"
        />
      </div>
      <fieldset class="note-extraction__field note-extraction__keep">
        <legend class="note-extraction__label">{{ editorMessage('editor.noteExtraction.keep') }}</legend>
        <CustomRadio
          name="note-extraction-keep"
          value="reference"
          :model-value="state.keep"
          :disabled="state.saving"
          @update:model-value="setNoteExtractionKeep"
        >{{ editorMessage('editor.noteExtraction.keep.reference') }}</CustomRadio>
        <CustomRadio
          name="note-extraction-keep"
          value="nothing"
          :model-value="state.keep"
          :disabled="state.saving"
          @update:model-value="setNoteExtractionKeep"
        >{{ editorMessage('editor.noteExtraction.keep.nothing') }}</CustomRadio>
      </fieldset>
      <ul v-if="impact.length > 0" class="note-extraction__impact">
        <li v-for="line in impact" :key="line">{{ line }}</li>
      </ul>
      <p v-if="state.error" class="note-extraction__error" role="alert">{{ state.error }}</p>
    </div>
    <template #footer>
      <div class="note-extraction__footer">
        <ActionButtons
          :primary-action-text="editorMessage('editor.noteExtraction.submit')"
          :secondary-action-text="editorMessage('editor.noteExtraction.cancel')"
          :is-primary-action-disabled="state.saving"
          @primary-click="editorNoteExtraction.submit()"
          @secondary-click="editorNoteExtraction.cancel()"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ActionButtons, CustomRadio, CustomSelect, CustomTextInput, Modal } from '@linnya/renderer-ui'
import { useEditorLocalization } from '../../../ui/useEditorLocalization'
import type { NoteExtractionKeep } from '../definitions/noteExtraction'
import { readNoteExtractionFolderChoices, readNoteExtractionImpact, readNoteExtractionLead } from '../functions/noteExtractionText'
import { editorNoteExtraction } from '../orchestration/editorNoteExtraction'
import {
  noteExtractionDialogState as state,
  setNoteExtractionFolder,
  setNoteExtractionKeep as setKeep,
  setNoteExtractionName,
} from '../store/noteExtractionDialogStore'

// 项目名由布局层传入：根目录一项写成“项目名（项目根目录）”，编辑器不直接读工作区的项目状态。
const props = defineProps<{ projectName: string | null }>()
const { editorMessage } = useEditorLocalization()
const nameInput = ref<InstanceType<typeof CustomTextInput> | null>(null)

const lead = computed(() => (state.preview ? readNoteExtractionLead(state.preview, editorMessage) : ''))
const impact = computed(() => (state.preview ? readNoteExtractionImpact(state.preview, editorMessage) : []))
const folderOptions = computed(() => readNoteExtractionFolderChoices(
  state.folders,
  props.projectName
    ? editorMessage('editor.noteExtraction.rootFolderOf', { project: props.projectName })
    : editorMessage('editor.noteExtraction.rootFolder'),
).map(choice => ({ value: choice.id, text: choice.label })))

const setNoteExtractionKeep = (keep: NoteExtractionKeep) => setKeep(keep)

// 打开时全选预填名称：多数人要么直接抽出，要么整段改掉；名称有问题（重名、空）时把焦点放回名称框。
watch(() => state.visible, async visible => {
  if (!visible) return
  await nextTick()
  nameInput.value?.focus()
  nameInput.value?.select()
})
watch(() => state.error, async error => {
  if (!error || !state.visible) return
  await nextTick()
  nameInput.value?.focus()
})

function submitOnEnter(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing || !(event.target instanceof HTMLInputElement) || event.target.type === 'radio') return
  event.preventDefault()
  void editorNoteExtraction.submit()
}
</script>
