<template>
  <Modal
    v-if="shownDetail"
    :is-visible="detailVisible"
    :title="shownDetail.skill.name"
    width="960px"
    height="680px"
    scroll-mode="internal"
    :close-on-overlay-click="false"
    @close="closeDetail"
    @after-leave="onDetailAfterLeave"
  >
    <template #title-extra>
      <span class="skills-tag">{{ message(sourceTagKeys[shownDetail.skill.source]) }}</span>
    </template>
    <div class="skills-detail">
      <p class="skills-detail-summary">
        {{ shownDetail.skill.error || shownDetail.skill.description }}
      </p>
      <div class="skills-detail-body">
        <SkillDetailScroll class="skills-files-scroll">
          <nav
            class="skills-files"
            :aria-label="message('files')"
          >
            <template
              v-for="row in shownFileRows"
              :key="`${row.kind}:${row.path}`"
            >
              <span
                v-if="row.kind === 'directory'"
                class="skills-file-directory"
                :style="{ '--skills-file-depth': row.depth }"
              >{{ row.label }}</span>
              <button
                v-else
                type="button"
                class="skills-file"
                :class="{ 'is-active': row.path === shownDetail.file }"
                :style="{ '--skills-file-depth': row.depth }"
                :aria-current="row.path === shownDetail.file ? 'true' : undefined"
                :disabled="state.busy"
                @click="selectFile(row.path)"
              >
                <span class="skills-file-name"><MiddleTruncateText :text="row.label" /></span>
                <span
                  v-if="row.path === shownDetail.file && dirty"
                  class="skills-file-dirty"
                  role="img"
                  :aria-label="message('unsaved')"
                />
              </button>
            </template>
          </nav>
        </SkillDetailScroll>
        <div class="skills-editor-panel">
          <div class="skills-editor-toolbar">
            <span class="skills-editor-path"><MiddleTruncateText :text="shownDetail.file" /></span>
          </div>
          <MarkdownFileEditor
            v-if="isMarkdown"
            :key="`${shownDetail.skill.source}:${shownDetail.skill.name}:${shownDetail.file}`"
            v-model="editorText"
            class="skills-editor"
            :readonly="!editable || state.busy || shownDetail.original === null"
            :label="shownDetail.file"
          />
          <TextFileEditor
            v-else
            :key="`${shownDetail.skill.source}:${shownDetail.skill.name}:${shownDetail.file}`"
            v-model="editorText"
            class="skills-editor"
            :language="fileLanguage"
            :readonly="!editable || state.busy || shownDetail.original === null"
            :label="shownDetail.file"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <div class="skills-detail-footer">
        <div class="skills-detail-actions">
          <template v-if="editable">
            <BaseButton
              variant="plain"
              tone="danger"
              :disabled="state.busy"
              @click="remove"
            >
              {{ message('remove') }}
            </BaseButton>
            <BaseButton
              variant="secondary"
              :disabled="state.busy"
              @click="upgrade"
            >
              {{ message('upgrade') }}
            </BaseButton>
          </template>
        </div>
        <div class="skills-detail-actions">
          <p
            class="skills-detail-status"
            :class="{ 'is-error': state.feedback?.kind === 'error', 'is-success': state.feedback?.kind === 'success' }"
            :role="state.feedback?.kind === 'error' ? 'alert' : undefined"
          >
            {{ statusText }}
          </p>
          <ActionButtons
            v-if="editable"
            :primary-action-text="message('save')"
            :is-primary-action-disabled="state.busy || !dirty"
            @primary-click="save"
          />
        </div>
      </div>
    </template>
  </Modal>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { ActionButtons, BaseButton, Modal, useModalPresence, MiddleTruncateText } from '@linnya/renderer-ui';
import { buildFileTree } from '../functions/buildFileTree';
import { MarkdownFileEditor, TextFileEditor, resolveCodeFileLanguage } from '@/domains/editor/text-file';
import { useSkillManagement } from '../orchestration/useSkillManagement';
import type { SkillMessageKey } from '../definitions/messages';
import SkillDetailScroll from './SkillDetailScroll.vue';

const { state, detail, editable, dirty, draft, message, closeDetail, selectFile, upgrade, remove, save } = useSkillManagement();
// 关闭时 store 里的 detail 立即清空；弹窗要把关闭前的内容保留到离场动画结束，否则动画中途变成空白。
const { retained: shownDetail, visible: detailVisible, onAfterLeave: onDetailAfterLeave } = useModalPresence(detail);
const shownFileRows = computed(() => buildFileTree(shownDetail.value?.skill.files ?? []));
// 打开期间 shownDetail 跟随 store 同步更新，读它与读 draft 等价；写入仍走 store。
const editorText = computed({
  get: () => shownDetail.value?.draft ?? '',
  set: (value: string) => { draft.value = value; },
});
const sourceTagKeys: Record<'user' | 'builtin' | 'plugin', SkillMessageKey> = {
  user: 'tagUser', builtin: 'tagBuiltin', plugin: 'tagPlugin',
};
const isMarkdown = computed(() => /\.(md|markdown)$/i.test(shownDetail.value?.file ?? ''));
const fileLanguage = computed(() => resolveCodeFileLanguage(shownDetail.value?.file ?? ''));
/** 底部状态行：反馈优先；没有反馈时，只读 Skill 说明原因，可编辑 Skill 提示何时生效。 */
const statusText = computed(() => state.value.feedback?.message
  ?? (editable.value ? (dirty.value ? message('saveHint') : '') : message('readonly')));
</script>
