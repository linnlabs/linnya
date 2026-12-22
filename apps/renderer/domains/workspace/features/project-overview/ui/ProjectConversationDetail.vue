<!--
  对话页右侧详情栏，写法与多维表格的记录详情一致：标题 + 一行元信息（第 n / N 个 · 轮次 · 创建 · 最近活动），
  右上 上一个 / 下一个 / 更多。详情栏常驻、没有关闭按钮，也不放“展开整页”（对话本身就是整页）。
  Agent 一组是字段名在上、值在下；占用分项是数字明细，仍是名左值右的对账式两栏。
  对话的写操作（打开、置顶、改名、删除）交给页面装配层，这里只清理过程文件（走存储空间接口）。
-->
<template>
  <aside :class="[DETAIL_PANE_CLASSES.root, 'project-conversations__detail']" :aria-label="title">
    <div :class="DETAIL_PANE_CLASSES.head">
      <InlineTextInput
        v-if="renaming"
        v-model="renameDraft"
        class="project-conversations__rename"
        :aria-label="message('workspace.projectOverview.conversations.rename.label')"
        @commit="commitRename"
        @cancel="renaming = false"
      />
      <h2 v-else :class="DETAIL_PANE_CLASSES.title">{{ title }}</h2>
      <div class="project-conversations__detail-actions">
        <IconButton
          size="xs"
          variant="ghost"
          :label="message('workspace.projectOverview.conversations.detail.previous')"
          :disabled="position?.previousId == null"
          @click="emit('previous')"
        >
          <ChevronIcon direction="up" />
        </IconButton>
        <IconButton
          size="xs"
          variant="ghost"
          :label="message('workspace.projectOverview.conversations.detail.next')"
          :disabled="position?.nextId == null"
          @click="emit('next')"
        >
          <ChevronIcon direction="down" />
        </IconButton>
        <ProjectConversationMoreMenu
          :label="message('workspace.projectOverview.conversations.menu.more')"
          :options="menuOptions"
          @select="handleMenu"
        />
      </div>
    </div>
    <p :class="DETAIL_PANE_CLASSES.meta">{{ metaText }}</p>

    <p v-if="detailStatus === 'error'" :class="DETAIL_PANE_CLASSES.note">
      {{ message('workspace.projectOverview.conversations.detail.loadFailed') }}
    </p>

    <section :class="DETAIL_PANE_CLASSES.section">
      <h3 :class="DETAIL_PANE_CLASSES.label">{{ message('workspace.projectOverview.conversations.detail.agents') }}</h3>
      <dl class="project-conversations__fields">
        <div class="project-conversations__field">
          <dt>{{ message('workspace.projectOverview.conversations.detail.replied') }}</dt>
          <dd>{{ repliedText ?? message('workspace.projectOverview.conversations.detail.noReply') }}</dd>
        </div>
        <div class="project-conversations__field">
          <dt>{{ message('workspace.projectOverview.conversations.detail.selected') }}</dt>
          <dd>{{ selectedAgentText }}</dd>
        </div>
        <div v-if="subrunCount > 0" class="project-conversations__field">
          <dt>{{ message('workspace.projectOverview.actor.subrun') }}</dt>
          <dd>{{ message('workspace.projectOverview.conversations.detail.subrunCount', { count: subrunCount }) }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="excerpt" :class="DETAIL_PANE_CLASSES.section">
      <h3 :class="DETAIL_PANE_CLASSES.label">{{ message('workspace.projectOverview.conversations.detail.match') }}</h3>
      <p class="project-conversations__quote">{{ excerpt }}</p>
    </section>

    <div v-if="detail" :class="[DETAIL_PANE_CLASSES.body, { [DETAIL_PANE_CLASSES.stale]: detailIsStale }]">
      <section v-if="detail.first_question" :class="DETAIL_PANE_CLASSES.section">
        <h3 :class="DETAIL_PANE_CLASSES.label">{{ message('workspace.projectOverview.conversations.detail.firstQuestion') }}</h3>
        <p class="project-conversations__quote">{{ detail.first_question }}</p>
      </section>
      <section v-if="detail.last_answer" :class="DETAIL_PANE_CLASSES.section">
        <h3 :class="DETAIL_PANE_CLASSES.label">{{ message('workspace.projectOverview.conversations.detail.lastAnswer') }}</h3>
        <p class="project-conversations__quote">{{ detail.last_answer }}</p>
      </section>
      <section v-if="detail.changed_documents.length > 0" :class="DETAIL_PANE_CLASSES.section">
        <h3 :class="DETAIL_PANE_CLASSES.label">
          {{ message('workspace.projectOverview.conversations.detail.documents') }}
          <span :class="DETAIL_PANE_CLASSES.labelCount">{{ detail.changed_documents.length }}</span>
        </h3>
        <ul class="project-conversations__docs">
          <li v-for="document in detail.changed_documents" :key="document.document_id">
            <NavListItem
              class="project-conversations__doc"
              :disabled="document.deleted"
              @click="openDocument(document)"
            >
              <template #icon>
                <component
                  :is="presentation.documentType(document.node_type).iconComponent"
                  class="project-conversations__doc-icon"
                  :class="presentation.documentType(document.node_type).iconClass"
                />
              </template>
              <MiddleTruncateText :text="document.title" />
              <template #trailing>
                <template v-if="document.deleted">
                  {{ message('workspace.projectOverview.conversations.detail.documentDeleted') }}
                </template>
                <template v-else>
                  <span v-if="(document.pending_revision_count ?? 0) > 0" class="project-overview__pending">
                    {{ message('workspace.projectOverview.pending.revisions', { count: document.pending_revision_count ?? 0 }) }}
                  </span>
                  <span v-if="(document.pending_revision_count ?? 0) > 0"> · </span>
                  {{ historyTime(document.last_changed_at) }}
                </template>
              </template>
            </NavListItem>
          </li>
        </ul>
      </section>
    </div>

    <section :class="DETAIL_PANE_CLASSES.section">
      <h3 :class="DETAIL_PANE_CLASSES.label">
        {{ message('workspace.projectOverview.conversations.detail.storage') }}
        <span :class="DETAIL_PANE_CLASSES.labelCount">
          {{ storage === null
            ? message('workspace.projectOverview.conversations.detail.storageMeasuring')
            : bytesText(projectConversationStorageBytes(storage)) }}
        </span>
      </h3>
      <dl v-if="storage" class="project-conversations__storage">
        <div>
          <dt>{{ message('workspace.projectOverview.conversations.detail.storageRecords') }}</dt>
          <dd>{{ bytesText(storage.record_bytes) }}</dd>
        </div>
        <div v-if="storage.attachment_bytes > 0">
          <dt
            :data-linnya-tooltip="storage.has_shared_attachments
              ? message('workspace.projectOverview.conversations.detail.storageShared')
              : undefined"
          >{{ message('workspace.projectOverview.conversations.detail.storageAttachments') }}</dt>
          <dd>{{ bytesText(storage.attachment_bytes) }}</dd>
        </div>
        <div v-if="storage.work_files_state !== 'not_created'">
          <dt>{{ message('workspace.projectOverview.conversations.detail.storageWorkFiles') }}</dt>
          <dd>
            <template v-if="storage.work_file_bytes === null">
              {{ message('workspace.projectOverview.conversations.detail.storageUnavailable') }}
            </template>
            <template v-else>
              {{ bytesText(storage.work_file_bytes) }}
              <LinkButton
                v-if="canClear"
                class="project-conversations__link"
                tone="secondary"
                underline="always"
                :disabled="clearing"
                @click="clearWorkFiles"
              >{{ message('workspace.projectOverview.conversations.detail.clear') }}</LinkButton>
            </template>
          </dd>
        </div>
      </dl>
    </section>

    <div class="project-conversations__foot">
      <BaseButton variant="secondary" size="md" @click="actions.open(row.conversation_id)">
        <template #icon><ChatIcon /></template>
        {{ message('workspace.projectOverview.conversations.detail.open') }}
      </BaseButton>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatStorageBytes, useHistoryTime } from '@app/localization';
import { BaseButton, DETAIL_PANE_CLASSES, IconButton, InlineTextInput, LinkButton, MiddleTruncateText, NavListItem, type CustomSelectOption } from '@linnya/renderer-ui';
import { ChatIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import type {
  ProjectConversationChangedDocument,
  ProjectConversationDetail,
  ProjectConversationRow,
} from '@app/schemas';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectConversationActions } from '../definitions/projectConversations';
import type { ProjectOverviewDocumentTarget, ProjectOverviewPresentation } from '../definitions/projectOverview';
import type { ProjectConversationPosition } from '../functions/projectConversationNavigation';
import { projectConversationStorageBytes } from '../functions/projectConversationRows';
import { clearProjectConversationWorkFiles } from '../orchestration/clearProjectConversationWorkFiles';
import ProjectConversationMoreMenu from './ProjectConversationMoreMenu.vue';

type MenuAction = 'open' | 'pin' | 'rename' | 'clear' | 'delete';

const props = defineProps<{
  row: ProjectConversationRow;
  title: string;
  detail: ProjectConversationDetail | null;
  detailStatus: 'idle' | 'loading' | 'ready' | 'error';
  /** 显示的还是上一个对话的详情（新详情未到）；样式延迟变淡。 */
  detailIsStale: boolean;
  excerpt: string | null;
  /** 在当前筛选与排序后的列表里的位置；选中的对话不在列表里时为 null。 */
  position: ProjectConversationPosition | null;
  repliedText: string | null;
  selectedAgentText: string;
  subrunCount: number;
  running: boolean;
  presentation: ProjectOverviewPresentation;
  actions: ProjectConversationActions;
}>();

const emit = defineEmits<{
  previous: [];
  next: [];
  'open-document': [target: ProjectOverviewDocumentTarget];
  /** 存储变化（清理过程文件）后请视图重测这个对话。 */
  remeasure: [conversationId: string];
}>();

const { workspaceMessage: message, currentLocale } = useWorkspaceLocalization();
const { historyTime } = useHistoryTime();
const storage = computed(() => props.row.storage);

function bytesText(bytes: number): string {
  return formatStorageBytes(bytes, currentLocale.value);
}

const metaText = computed(() => [
  ...(props.position === null
    ? []
    : [message('workspace.projectOverview.conversations.detail.position', {
        position: props.position.position,
        total: props.position.total,
      })]),
  message('workspace.projectOverview.conversations.detail.turns', { count: props.row.turn_count }),
  message('workspace.projectOverview.conversations.detail.created', { time: historyTime(props.row.created_at) }),
  props.running
    ? message('workspace.projectOverview.conversations.running')
    : message('workspace.projectOverview.conversations.detail.activity', { time: historyTime(props.row.last_event_at) }),
].join(' · '));

function openDocument(document: ProjectConversationChangedDocument): void {
  if (document.deleted) return;
  emit('open-document', {
    documentId: document.document_id,
    nodeType: document.node_type,
    title: document.title,
    parentId: document.parent_id,
  });
}

const canClear = computed(() => (
  storage.value !== null && storage.value.work_files_state === 'available' && (storage.value.work_file_bytes ?? 0) > 0
));

const menuOptions = computed<CustomSelectOption<MenuAction>[]>(() => [
  { value: 'open', text: message('workspace.projectOverview.conversations.menu.open') },
  {
    value: 'pin',
    text: message(props.row.is_pinned
      ? 'workspace.projectOverview.conversations.menu.unpin'
      : 'workspace.projectOverview.conversations.menu.pin'),
  },
  { value: 'rename', text: message('workspace.projectOverview.conversations.menu.rename') },
  ...(canClear.value
    ? [{ value: 'clear' as const, text: message('workspace.projectOverview.conversations.menu.clearWorkFiles') }]
    : []),
  { isSeparator: true },
  { value: 'delete', text: message('workspace.projectOverview.conversations.menu.delete'), variant: 'danger' },
]);

// 改名只对当时选中的那个对话有效：换了对话（上一个 / 下一个、点另一行）就收起编辑框。
const renaming = ref(false);
const renameDraft = ref('');
watch(() => props.row.conversation_id, () => { renaming.value = false; });

async function commitRename(): Promise<void> {
  const row = props.row;
  const title = renameDraft.value.trim();
  renaming.value = false;
  if (!title || title === row.title) return;
  await props.actions.rename(row.conversation_id, title);
}

const clearing = ref(false);
async function clearWorkFiles(): Promise<void> {
  if (clearing.value) return;
  const row = props.row;
  clearing.value = true;
  try {
    const cleared = await clearProjectConversationWorkFiles({ conversationId: row.conversation_id, title: props.title, message });
    if (cleared) emit('remeasure', row.conversation_id);
  } finally {
    clearing.value = false;
  }
}

async function handleMenu(action: MenuAction): Promise<void> {
  const row = props.row;
  switch (action) {
    case 'open': props.actions.open(row.conversation_id); return;
    case 'pin': await props.actions.setPinned(row.conversation_id, !row.is_pinned); return;
    case 'rename':
      // 编辑框挂载即聚焦并全选；菜单收起时焦点已在框里，不会再还给“更多”按钮。
      renameDraft.value = props.title;
      renaming.value = true;
      return;
    case 'clear': await clearWorkFiles(); return;
    case 'delete': await props.actions.remove(row.conversation_id, props.title); return;
  }
}
</script>
