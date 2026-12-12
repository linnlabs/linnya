<template>
  <Modal
    :is-visible="isVisible"
    :title="message('backlinks.title')"
    width="600px"
    max-width="92vw"
    max-height="620px"
    scroll-mode="content"
    @close="emit('close')"
    @after-leave="emit('after-leave')"
  >
    <div class="document-backlinks-panel">
      <div class="document-backlinks-toolbar">
        <p role="status">
          {{ summary }}
        </p>
        <BaseButton
          variant="plain"
          size="sm"
          :disabled="state.phase === 'loading'"
          @click="controller.load()"
        >
          {{ message('backlinks.refresh') }}
        </BaseButton>
      </div>
      <p
        v-if="state.error"
        role="alert"
        class="document-backlinks-alert"
      >
        {{ message('backlinks.error') }}
      </p>
      <p
        v-if="state.linkNotice"
        role="status"
        class="document-backlinks-alert"
      >
        {{ message(`backlinks.linkNotice.${state.linkNotice}`) }}
      </p>
      <section
        v-for="group in groups"
        :key="group.kind"
        class="document-backlinks-group"
        :data-group="group.kind"
      >
        <h3 class="document-backlinks-heading">
          {{ message(`backlinks.group.${group.kind}`) }}<span>{{ group.count }}</span>
        </h3>
        <p
          v-if="group.kind === 'pending'"
          class="document-backlinks-note"
        >
          {{ group.sourceTitles.length === 1
            ? message('backlinks.group.pendingNote', { title: group.sourceTitles[0] })
            : message('backlinks.group.pendingNoteMany') }}
        </p>
        <p
          v-else-if="group.kind === 'mentions'"
          class="document-backlinks-note"
        >
          {{ message('backlinks.group.mentionsNote') }}
          <template v-if="state.mentionsTruncated">
            {{ message('backlinks.group.mentionsTruncated', { count: group.count }) }}
          </template>
        </p>
        <ul class="document-backlinks-list">
          <li
            v-for="row in group.rows"
            :key="row.key"
          >
            <button
              type="button"
              class="document-backlinks-row"
              @click="controller.open(row.target)"
            >
              <span class="document-backlinks-source">
                <component
                  :is="readIcon(row.sourceNodeType)"
                  class="document-backlinks-icon"
                  aria-hidden="true"
                />
                <span class="document-backlinks-title"><MiddleTruncateText :text="row.sourceTitle" /></span>
                <small v-if="row.section">· {{ row.section }}</small>
                <span
                  v-if="row.pendingRemoval"
                  class="document-backlinks-tag"
                  :data-linnya-tooltip="message('backlinks.pendingRemovalHint')"
                >{{ message('backlinks.pendingRemoval') }}</span>
              </span>
              <span
                v-if="row.context"
                class="document-backlinks-context"
              >{{ row.context.before }}<mark :class="{ 'is-plain': row.mention }">{{ row.context.hit }}</mark>{{ row.context.after }}</span>
              <span
                v-else
                class="document-backlinks-context is-count"
              >{{ message('backlinks.count', { count: row.referenceCount }) }}</span>
              <small
                v-if="row.mention && !row.mention.linkable"
                class="document-backlinks-hint"
              >{{ message('backlinks.linkBlocked') }}</small>
            </button>
            <BaseButton
              v-if="row.mention"
              variant="soft"
              size="sm"
              class="document-backlinks-action"
              :disabled="!row.mention.linkable || state.linking || state.phase === 'loading'"
              @click="controller.link(row.mention)"
            >
              {{ message('backlinks.link') }}
            </BaseButton>
          </li>
        </ul>
      </section>
    </div>
  </Modal>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, type Component } from 'vue';
import { BaseButton, Modal, MiddleTruncateText } from '@linnya/renderer-ui';
import type { OpenBacklinkOccurrence } from '../definitions/backlinksPanel';
import { countBacklinkReferences, readBacklinkGroups } from '../functions/backlinkGroups';
import { createBacklinksPanelState } from '../store/backlinksPanelState';
import { createBacklinksPanelController } from '../orchestration/createBacklinksPanelController';
import { createBacklinksPanelPort } from '../adapters/createBacklinksPanelPort';
import { useBacklinksMessages } from '../locales/backlinksMessages';
import './documentBacklinksPanel.css';
const props = withDefaults(defineProps<{
  /** 默认显示；宿主用 useModalPresence 挂载时传入，关闭时先变为 false 播放离场，after-leave 后再卸载。 */
  isVisible?: boolean;
  documentId: string;
  projectId: string;
  readIcon: (nodeType: string) => Component;
  /** 跳到来源里的那一处；由 App 接到编辑器上。 */
  openOccurrence: OpenBacklinkOccurrence;
}>(), { isVisible: true });
const emit = defineEmits<{ close: []; 'after-leave': [] }>();
const { message } = useBacklinksMessages();
const store = createBacklinksPanelState();
const state = store.state;
const scope = { documentId: props.documentId, projectId: props.projectId };
const controller = createBacklinksPanelController(scope, store, createBacklinksPanelPort(scope, props.openOccurrence));
const groups = computed(() => readBacklinkGroups(state.value));
const summary = computed(() => {
  const references = countBacklinkReferences(state.value);
  const mentions = state.value.mentions.length;
  // 首次加载时还没有内容可数；之后刷新期间保留旧的数字，不闪成“加载中”。
  if (state.value.phase === 'loading' && !references && !mentions) return message('backlinks.loading');
  if (!references && !mentions) return message('backlinks.empty');
  if (!references) return message('backlinks.summaryMentionsOnly', { mentions });
  const params = { documents: state.value.documentCount, references, mentions };
  return message(mentions ? 'backlinks.summaryWithMentions' : 'backlinks.summary', params);
});
void controller.load();
onBeforeUnmount(controller.close);
</script>
