<!--
  项目自动化页“来件登记”管理区块：
  通过 ScheduledTasksView 的 slot 由 ScheduledTasksPage 装配，不耦合 scheduled-tasks 内部实现；
  全局页支持选择项目，项目页自动锁定当前项目，仅在打开期订阅 inbox.onChanged。
-->
<template>
  <section
    class="inbox-registration"
    :aria-label="registrationMessage('inboxRegistration.title')"
    data-testid="inbox-registration-section"
  >
    <header class="inbox-registration__header">
      <div class="inbox-registration__heading">
        <div class="inbox-registration__title-row">
          <h2 class="inbox-registration__title">{{ registrationMessage('inboxRegistration.title') }}</h2>
          <span
            v-if="projectId !== null && controller.selectedProjectId.value"
            class="inbox-registration__scope-chip"
            data-testid="inbox-registration-project-scope"
          >
            {{ selectedProjectName }}
          </span>
        </div>
        <p class="inbox-registration__subtitle">{{ registrationMessage('inboxRegistration.subtitle') }}</p>
      </div>

      <div class="inbox-registration__toolbar">
        <CustomSelect
          v-if="projectId === null && projectOptions.length > 0"
          class="inbox-registration__project-select"
          :model-value="controller.selectedProjectId.value"
          :options="projectOptions"
          :placeholder="registrationMessage('inboxRegistration.projectPlaceholder')"
          :trigger-aria-label="registrationMessage('inboxRegistration.projectLabel')"
          :search-placeholder="registrationMessage('inboxRegistration.projectSearch')"
          searchable
          show-selected-checkmark
          use-portal-to-body
          option-label-overflow="ellipsis"
          data-testid="inbox-registration-project-select"
          @update:model-value="handleProjectSelect"
        />

        <IconButton
          size="md"
          :label="registrationMessage('inboxRegistration.refresh')"
          :disabled="!controller.selectedProjectId.value || controller.loadState.value === 'loading'"
          data-testid="inbox-registration-refresh"
          @click="controller.reload(false)"
        >
          <RefreshIcon />
        </IconButton>

        <BaseButton
          variant="outline"
          tone="accent"
          size="md"
          shape="pill"
          :disabled="!controller.selectedProjectId.value || !controller.apiAvailable.value"
          data-testid="inbox-registration-new-draft"
          @click="openDraftDialog"
        >
          <template #icon><AddIcon /></template>
          {{ registrationMessage('inboxRegistration.newDraft') }}
        </BaseButton>
      </div>
    </header>

    <p v-if="!controller.apiAvailable.value" class="inbox-registration-banner" role="status">
      {{ registrationMessage('inboxRegistration.unavailable') }}
    </p>

    <div
      v-else-if="!controller.selectedProjectId.value"
      class="inbox-registration__state"
      data-testid="inbox-registration-no-project"
    >
      <p class="inbox-registration__state-title">{{ registrationMessage('inboxRegistration.noProjectTitle') }}</p>
      <p>{{ registrationMessage('inboxRegistration.noProjectHint') }}</p>
    </div>

    <template v-else>
      <p
        v-if="controller.actionError.value"
        class="inbox-registration-banner is-error"
        role="alert"
        data-testid="inbox-registration-action-error"
      >
        {{ controller.actionError.value }}
      </p>

      <div
        v-if="controller.loadState.value === 'error'"
        class="inbox-registration__state"
        role="alert"
        data-testid="inbox-registration-load-error"
      >
        <p>{{ controller.loadError.value || registrationMessage('inboxRegistration.loadFailed') }}</p>
        <BaseButton variant="secondary" size="sm" @click="controller.reload(false)">
          {{ registrationMessage('inboxRegistration.retryLoad') }}
        </BaseButton>
      </div>

      <SkeletonRows
        v-else-if="controller.loadState.value !== 'ready'"
        class="inbox-registration__skeleton"
        :rows="3"
        :label="registrationMessage('inboxRegistration.loading')"
      />

      <template v-else>
        <!-- 规则列表：展示草稿、已启用、已暂停规则 -->
        <div class="inbox-registration__block">
          <div class="inbox-registration__block-head">
            <h3 class="inbox-registration__block-title">
              {{ registrationMessage('inboxRegistration.rules.heading') }}
            </h3>
            <span class="inbox-registration__block-count">
              {{ registrationMessage('inboxRegistration.rules.count', { count: controller.activeRules.value.length }) }}
            </span>
          </div>

          <div
            v-if="controller.activeRules.value.length === 0"
            class="inbox-registration__empty-card"
            data-testid="inbox-registration-rules-empty"
          >
            <p class="inbox-registration__empty-title">
              {{ registrationMessage('inboxRegistration.rules.emptyTitle') }}
            </p>
            <p class="inbox-registration__empty-hint">
              {{ registrationMessage('inboxRegistration.rules.emptyHint') }}
            </p>
          </div>

          <div v-else class="inbox-registration__rule-list">
            <article
              v-for="rule in controller.activeRules.value"
              :key="rule.id"
              class="inbox-registration-rule"
              :data-testid="`inbox-registration-rule-${rule.id}`"
            >
              <header class="inbox-registration-rule__header">
                <div class="inbox-registration-rule__title-group">
                  <span class="inbox-registration-rule__name">{{ rule.name }}</span>
                  <span
                    class="inbox-registration-pill"
                    :class="`is-${ruleStateInfo(rule.state).tone}`"
                    data-testid="inbox-registration-rule-state"
                  >
                    {{ ruleStateInfo(rule.state).text }}
                  </span>
                  <span class="inbox-registration-rule__version">
                    {{ registrationMessage('inboxRegistration.rules.version', { version: rule.version }) }}
                  </span>
                </div>

                <div class="inbox-registration-rule__actions">
                  <BaseButton
                    v-if="canPreviewRegistrationRule(rule)"
                    variant="secondary"
                    size="sm"
                    :disabled="isRuleBusy(rule.id)"
                    data-testid="inbox-registration-rule-preview"
                    @click="openPreviewDialog(rule)"
                  >
                    {{ registrationMessage('inboxRegistration.rules.previewEnable') }}
                  </BaseButton>
                  <BaseButton
                    v-if="canPauseRegistrationRule(rule)"
                    variant="secondary"
                    size="sm"
                    :disabled="isRuleBusy(rule.id)"
                    data-testid="inbox-registration-rule-pause"
                    @click="handlePauseRule(rule)"
                  >
                    {{ registrationMessage(isRuleBusy(rule.id) ? 'inboxRegistration.rules.pausing' : 'inboxRegistration.rules.pause') }}
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    tone="danger"
                    size="sm"
                    :disabled="isRuleBusy(rule.id)"
                    data-testid="inbox-registration-rule-remove"
                    @click="removeConfirmRule = rule"
                  >
                    {{ registrationMessage('inboxRegistration.rules.remove') }}
                  </BaseButton>
                </div>
              </header>

              <dl class="inbox-registration-kv">
                <div>
                  <dt>{{ registrationMessage('inboxRegistration.rules.sourceAccount') }}</dt>
                  <dd>{{ rule.source }} / {{ rule.account }}</dd>
                </div>
                <div>
                  <dt>{{ registrationMessage('inboxRegistration.rules.destination') }}</dt>
                  <dd :title="[rule.plugin_id, rule.target_id, rule.rule_id].join(' / ')">
                    {{ registrationMessage('inboxRegistration.receipt.destination', {
                      target: rule.destination?.target ?? rule.plugin_id, rule: rule.destination?.rule ?? rule.rule_id,
                    }) }}
                  </dd>
                </div>
                <div>
                  <dt>{{ registrationMessage('inboxRegistration.rules.createdAt') }}</dt>
                  <dd class="inbox-registration-tabular">{{ historyDateTime(rule.created_at) }}</dd>
                </div>
              </dl>

              <div class="inbox-registration-rule__mappings">
                <span class="inbox-registration-rule__mappings-label">
                  {{ registrationMessage('inboxRegistration.rules.mappings') }}
                </span>
                <span class="inbox-registration-rule__chips">
                  <code
                    v-for="row in rule.mappings"
                    :key="`${row.from}-${row.to}`"
                    class="inbox-registration-chip"
                  >{{ presentInboxFieldLabel(row.from, registrationMessage) }} → {{ row.to }}</code>
                </span>
              </div>
            </article>
          </div>
        </div>

        <!-- 近次运行记录与分页 -->
        <div class="inbox-registration__block">
          <div class="inbox-registration__block-head">
            <h3 class="inbox-registration__block-title">
              {{ registrationMessage('inboxRegistration.works.heading') }}
            </h3>
          </div>

          <p
            v-if="controller.works.value.length === 0"
            class="inbox-registration__works-empty"
            data-testid="inbox-registration-works-empty"
          >
            {{ registrationMessage('inboxRegistration.works.empty') }}
          </p>

          <div v-else class="inbox-registration__work-list">
            <InboxRegistrationWorkRow
              v-for="work in controller.works.value"
              :key="work.id"
              :work="work"
              :project-name="resolveWorkProjectName(work.project_id)"
              :rule-name="resolveRuleDisplayName(work.subscription_id, controller.allRules.value)"
              :rule="findRuleById(work.subscription_id)"
              :busy="isWorkBusy(work.id)"
              @open-original="emit('open-original', $event.project_id, $event.item_id)"
              @check="handleWorkAction($event, 'check')"
              @retry="handleWorkAction($event, 'retry')"
              @request-verify="verifyConfirmWork = $event"
              @request-dismiss="dismissConfirmWork = $event"
            />
          </div>

          <p
            v-if="controller.loadMoreError.value"
            class="inbox-registration-dialog__error"
            role="alert"
          >
            {{ controller.loadMoreError.value }}
          </p>

          <div v-if="controller.nextCursor.value !== null" class="inbox-registration__more">
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="controller.loadingMoreWorks.value"
              data-testid="inbox-registration-works-load-more"
              @click="controller.loadMoreWorks()"
            >
              {{ registrationMessage(controller.loadingMoreWorks.value ? 'inboxRegistration.works.loadingMore' : 'inboxRegistration.works.loadMore') }}
            </BaseButton>
          </div>
        </div>
      </template>
    </template>

    <!-- 新建草稿弹窗 -->
    <InboxRegistrationDraftDialog
      :visible="draftDialogOpen"
      :project-id="controller.selectedProjectId.value"
      :samples="controller.samples.value"
      :samples-load-state="controller.samplesLoadState.value"
      :samples-error="controller.samplesError.value"
      :samples-next-cursor="controller.samplesNextCursor.value"
      :loading-more-samples="controller.loadingMoreSamples.value"
      :submitting="controller.proposing.value"
      :submit-error="draftSubmitError"
      @close="closeDraftDialog"
      @submit="handleCreateDraft"
      @retry-samples="controller.loadSamples(false)"
      @load-more-samples="controller.loadSamples(true)"
    />

    <!-- 预览并确认启用弹窗 -->
    <InboxRegistrationPreviewDialog
      :visible="previewRuleTarget !== null"
      :project-id="controller.selectedProjectId.value"
      :rule="previewRuleTarget"
      :samples="controller.samples.value"
      :samples-load-state="controller.samplesLoadState.value"
      :samples-error="controller.samplesError.value"
      :samples-next-cursor="controller.samplesNextCursor.value"
      :loading-more-samples="controller.loadingMoreSamples.value"
      :preview="controller.preview.value"
      :previewing="controller.previewing.value"
      :enabling="controller.enabling.value"
      :dialog-error="previewDialogError"
      @close="closePreviewDialog"
      @run-preview="handleRunPreview"
      @confirm-enable="handleConfirmEnable"
      @clear-preview="handleClearPreview"
      @retry-samples="controller.loadSamples(false)"
      @load-more-samples="controller.loadSamples(true)"
    />

    <!-- 删除规则确认（说明会取消排队中的运行） -->
    <AlertDialog
      :visible="removeConfirmRule !== null"
      is-confirmation
      is-dangerous-action
      default-action="cancel"
      :title="removeConfirmRule ? registrationMessage('inboxRegistration.confirm.removeTitle', { name: removeConfirmRule.name }) : ''"
      :message="registrationMessage('inboxRegistration.confirm.removeMessage')"
      :risk-message="registrationMessage('inboxRegistration.confirm.removeRisk')"
      :confirm-text="registrationMessage('inboxRegistration.confirm.removeAction')"
      :cancel-text="registrationMessage('inboxRegistration.confirm.cancel')"
      @confirm="confirmRemoveRule"
      @cancel="removeConfirmRule = null"
    />

    <!-- uncertain 人工确认二次确认 -->
    <AlertDialog
      :visible="verifyConfirmWork !== null"
      is-confirmation
      default-action="cancel"
      :title="registrationMessage('inboxRegistration.confirm.verifyTitle')"
      :message="verifyConfirmWork ? registrationMessage('inboxRegistration.confirm.verifyMessage', { batch: verifyConfirmWork.id, title: verifyConfirmWork.title }) : ''"
      :risk-message="registrationMessage('inboxRegistration.confirm.verifyRisk')"
      :confirm-text="registrationMessage('inboxRegistration.confirm.verifyAction')"
      :cancel-text="registrationMessage('inboxRegistration.confirm.cancel')"
      @confirm="confirmVerifyWork"
      @cancel="verifyConfirmWork = null"
    />

    <!-- uncertain 不再处理二次确认 -->
    <AlertDialog
      :visible="dismissConfirmWork !== null"
      is-confirmation
      is-dangerous-action
      default-action="cancel"
      :title="registrationMessage('inboxRegistration.confirm.dismissTitle')"
      :message="dismissConfirmWork ? registrationMessage('inboxRegistration.confirm.dismissMessage', { batch: dismissConfirmWork.id, title: dismissConfirmWork.title }) : ''"
      :risk-message="registrationMessage('inboxRegistration.confirm.dismissRisk')"
      :confirm-text="registrationMessage('inboxRegistration.confirm.dismissAction')"
      :cancel-text="registrationMessage('inboxRegistration.confirm.cancel')"
      @confirm="confirmDismissWork"
      @cancel="dismissConfirmWork = null"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, toRef, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { InboxItem, InboxRule, InboxWork } from '@app/schemas/inbox';
import {
  AlertDialog,
  BaseButton,
  CustomSelect,
  IconButton,
  SkeletonRows,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon, RefreshIcon } from '@linnya/renderer-ui/icons';
import type {
  InboxRegistrationDraftForm,
  InboxRegistrationProjectOption,
  InboxRegistrationWorkAction,
} from '../definitions/inboxRegistration';
import {
  presentInboxFieldLabel,
  presentRuleState,
  resolveProjectDisplayName,
  resolveRuleDisplayName,
} from '../functions/inboxRegistrationPresentation';
import {
  canPauseRegistrationRule,
  canPreviewRegistrationRule,
} from '../functions/inboxRegistrationRules';
import { useInboxRegistrationController } from '../orchestration/useInboxRegistrationController';
import InboxRegistrationDraftDialog from './InboxRegistrationDraftDialog.vue';
import InboxRegistrationPreviewDialog from './InboxRegistrationPreviewDialog.vue';
import InboxRegistrationWorkRow from './InboxRegistrationWorkRow.vue';
import { useInboxRegistrationLocalization } from './useInboxRegistrationLocalization';
import '../styles/inboxRegistration.css';

const emit = defineEmits<{ 'open-original': [projectId: string, itemId: string] }>();
const props = withDefaults(defineProps<{
  readonly projectId: string | null;
  readonly projects: readonly InboxRegistrationProjectOption[];
  readonly active?: boolean;
}>(), {
  active: true,
});

const { registrationMessage } = useInboxRegistrationLocalization();
const { historyDateTime } = useHistoryTime();

const controller = useInboxRegistrationController({
  projectId: toRef(props, 'projectId'),
  projects: toRef(props, 'projects'),
  active: toRef(props, 'active'),
  message: registrationMessage,
});

const projectOptions = computed<readonly CustomSelectOption<string>[]>(() => props.projects.map(project => ({
  value: project.id,
  text: project.name.trim() || registrationMessage('inboxRegistration.untitledProject'),
})));

const selectedProjectName = computed(() => resolveProjectDisplayName(
  controller.selectedProjectId.value,
  props.projects,
  registrationMessage('inboxRegistration.untitledProject'),
));

function resolveWorkProjectName(projectId: string): string {
  return resolveProjectDisplayName(
    projectId,
    props.projects,
    registrationMessage('inboxRegistration.untitledProject'),
  );
}

function findRuleById(subscriptionId: string): InboxRule | null {
  return controller.allRules.value.find(rule => rule.id === subscriptionId) ?? null;
}

function ruleStateInfo(state: InboxRule['state']) {
  return presentRuleState(state, registrationMessage);
}

function isRuleBusy(ruleId: string): boolean {
  return controller.busyRuleIds.value.has(ruleId);
}

function isWorkBusy(workId: string): boolean {
  return controller.busyWorkIds.value.has(workId);
}

function handleProjectSelect(nextProjectId: string | null): void {
  controller.setSelectedProjectId(nextProjectId);
}

// ---- 新建草稿弹窗 ----

const draftDialogOpen = ref(false);
const draftSubmitError = ref('');

function openDraftDialog(): void {
  draftSubmitError.value = '';
  draftDialogOpen.value = true;
  void controller.loadSamples(false);
}

function closeDraftDialog(): void {
  draftDialogOpen.value = false;
  draftSubmitError.value = '';
}

async function handleCreateDraft(sample: InboxItem, form: InboxRegistrationDraftForm): Promise<void> {
  draftSubmitError.value = '';
  const outcome = await controller.proposeRule(sample, form);
  if (outcome.ok) {
    closeDraftDialog();
    return;
  }
  draftSubmitError.value = outcome.error ?? '';
}

// ---- 预览与确认启用弹窗 ----

const previewRuleId = ref<string | null>(null);
const previewDialogError = ref('');

/** 跟随最新规则列表投影，确保版本号刷新时弹窗立即感知并作废旧预览。 */
const previewRuleTarget = computed<InboxRule | null>(() => {
  if (previewRuleId.value === null) return null;
  const rule = controller.activeRules.value.find(item => item.id === previewRuleId.value) ?? null;
  return rule && canPreviewRegistrationRule(rule) ? rule : null;
});

function openPreviewDialog(rule: InboxRule): void {
  previewDialogError.value = '';
  previewRuleId.value = rule.id;
  controller.clearPreview();
  void controller.loadSamples(false);
}

function closePreviewDialog(): void {
  previewRuleId.value = null;
  previewDialogError.value = '';
  controller.clearPreview();
}

function handleClearPreview(): void {
  previewDialogError.value = '';
  controller.clearPreview();
}

async function handleRunPreview(rule: InboxRule, itemId: string): Promise<void> {
  previewDialogError.value = '';
  const outcome = await controller.previewRule(rule, itemId);
  if (!outcome.ok && outcome.error) {
    previewDialogError.value = outcome.error;
  }
}

async function handleConfirmEnable(rule: InboxRule, itemId: string): Promise<void> {
  previewDialogError.value = '';
  const outcome = await controller.enableRule(rule, itemId);
  if (outcome.ok) {
    closePreviewDialog();
    return;
  }
  previewDialogError.value = outcome.error ?? '';
}

// ---- 暂停、删除与运行记录确认框 ----

const removeConfirmRule = shallowRef<InboxRule | null>(null);
const verifyConfirmWork = shallowRef<InboxWork | null>(null);
const dismissConfirmWork = shallowRef<InboxWork | null>(null);

async function handlePauseRule(rule: InboxRule): Promise<void> {
  await controller.pauseRule(rule);
}

async function confirmRemoveRule(): Promise<void> {
  const target = removeConfirmRule.value;
  removeConfirmRule.value = null;
  if (!target) return;
  await controller.removeRule(target);
}

async function handleWorkAction(work: InboxWork, action: InboxRegistrationWorkAction): Promise<void> {
  await controller.runWorkAction(work, action);
}

async function confirmVerifyWork(): Promise<void> {
  const target = verifyConfirmWork.value;
  verifyConfirmWork.value = null;
  if (!target) return;
  await controller.runWorkAction(target, 'verify');
}

async function confirmDismissWork(): Promise<void> {
  const target = dismissConfirmWork.value;
  dismissConfirmWork.value = null;
  if (!target) return;
  await controller.runWorkAction(target, 'dismiss');
}

// 切换项目或离开页面时立即关闭所有弹窗与确认框，防止跨项目误操作。
watch([controller.selectedProjectId, () => props.active], () => {
  closeDraftDialog();
  closePreviewDialog();
  removeConfirmRule.value = null;
  verifyConfirmWork.value = null;
  dismissConfirmWork.value = null;
});
</script>
