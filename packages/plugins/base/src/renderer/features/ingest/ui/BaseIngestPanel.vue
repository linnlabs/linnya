<script setup lang="ts">
import { useHistoryTime } from '@app/localization';
import { AlertDialog, BaseButton, IconButton, Switch } from '@linnya/renderer-ui';
import { CloseIcon, RefreshIcon } from '@linnya/renderer-ui/icons';
import type {
  BaseIngestBatchProvenance,
  BaseIngestColumnLockView,
  BaseIngestMode,
  BaseIngestRuleStatus,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../grid';
import {
  formatIngestMessage,
  type IngestMessageKey,
} from '../definitions/ingestMessages';
import type { BaseIngestPanelController } from '../orchestration/useBaseIngestPanel';

const props = withDefaults(
  defineProps<{
    controller: BaseIngestPanelController;
    canToggleLocks?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    canToggleLocks: true,
    translate: defaultGridMessageTranslate,
  }
);

const { historyTime, historyDateTime } = useHistoryTime();

function tIngest(
  key: IngestMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatIngestMessage(props.translate, key, params);
}

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const sources = computed(() => props.controller.sources.value);
const selectedSource = computed(() => props.controller.selectedSource.value);
const loading = computed(() => props.controller.loading.value);
const busy = computed(() => props.controller.busy.value);
const errorMessage = computed(() => props.controller.errorMessage.value);
const pendingUnbind = computed(() => props.controller.pendingUnbindSource.value);
const pendingUnlock = computed(() => props.controller.pendingUnlockLock.value);

function sourceStatusLabel(status: BaseIngestRuleStatus): string {
  return tIngest(`base.ingest.status.${status}`);
}

function ruleStatusLabel(status: BaseIngestRuleStatus): string {
  return tIngest(`base.ingest.ruleStatus.${status}`);
}

function modeLabel(mode: BaseIngestMode): string {
  return tIngest(`base.ingest.mode.${mode}`);
}

function matchColumnLabel(rule: BaseIngestRuleView): string {
  if (!rule.matchFieldId) return tIngest('base.ingest.rule.matchNone');
  const field = rule.matchFieldLabel ?? rule.matchFieldId;
  return rule.matchReadOnly
    ? tIngest('base.ingest.rule.matchReadOnly', { field })
    : field;
}

function writableColumnsLabel(rule: BaseIngestRuleView): string {
  return rule.columns
    .map(col => {
      const name = col.label ?? col.fieldId;
      return col.available ? name : tIngest('base.ingest.rule.columnUnavailable', { field: name });
    })
    .join('、');
}

function lockStateHint(lock: BaseIngestColumnLockView): string {
  if (!lock.locked) return tIngest('base.ingest.locks.unlockedHint');
  return lock.active
    ? tIngest('base.ingest.locks.activeHint')
    : tIngest('base.ingest.locks.draftInactiveHint');
}

function callerLabel(provenance: BaseIngestBatchProvenance): string {
  const kindLabel = tIngest(`base.ingest.caller.${provenance.callerKind}`);
  const sender = provenance.externalSender?.name ?? provenance.externalSender?.entry;
  if (!sender) return kindLabel;
  return tIngest('base.ingest.caller.externalDetail', { kind: kindLabel, sender });
}
</script>

<template>
  <aside
    class="base-ingest-panel"
    :aria-label="tIngest('base.ingest.panelAria')"
    data-base-ingest-panel="true"
  >
    <header class="base-ingest-panel__header">
      <div class="base-ingest-panel__heading">
        <h2 class="base-ingest-panel__title">{{ tIngest('base.ingest.panelTitle') }}</h2>
        <span
          v-if="selectedSource"
          class="base-ingest-panel__badge"
          :class="`base-ingest-panel__badge--${selectedSource.status}`"
          :data-ingest-source-status="selectedSource.status"
        >
          {{ sourceStatusLabel(selectedSource.status) }}
        </span>
      </div>
      <div class="base-ingest-panel__header-actions">
        <IconButton
          size="sm"
          variant="ghost"
          :label="tIngest('base.ingest.refresh')"
          :disabled="loading || busy"
          data-ingest-refresh="true"
          @click="void controller.refresh()"
        >
          <RefreshIcon />
        </IconButton>
        <IconButton
          size="sm"
          variant="ghost"
          :label="tIngest('base.ingest.closeAria')"
          data-ingest-close="true"
          @click="controller.close()"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </header>

    <div class="base-ingest-panel__body" data-linnya-scrollbar="large">
      <p
        v-if="errorMessage"
        class="base-ingest-panel__error"
        role="alert"
        data-ingest-error="true"
      >
        {{ errorMessage }}
      </p>

      <div
        v-if="loading && sources.length === 0"
        class="base-ingest-panel__empty"
        role="status"
        data-ingest-loading="true"
      >
        <p class="base-ingest-panel__empty-hint">{{ tIngest('base.ingest.loading') }}</p>
      </div>

      <div
        v-else-if="sources.length === 0"
        class="base-ingest-panel__empty"
        data-ingest-empty="true"
      >
        <p class="base-ingest-panel__empty-title">{{ tIngest('base.ingest.emptyTitle') }}</p>
        <p class="base-ingest-panel__empty-hint">{{ tIngest('base.ingest.emptyHint') }}</p>
      </div>

      <template v-else-if="selectedSource">
        <div
          v-if="sources.length > 1"
          class="base-ingest-panel__source-tabs"
          role="tablist"
          :aria-label="tIngest('base.ingest.sourceListAria')"
        >
          <button
            v-for="source in sources"
            :key="source.sourceId"
            type="button"
            role="tab"
            class="base-ingest-panel__source-tab"
            :class="{
              'base-ingest-panel__source-tab--active': source.sourceId === selectedSource.sourceId,
            }"
            :aria-selected="source.sourceId === selectedSource.sourceId"
            :data-ingest-source-tab="source.sourceId"
            @click="controller.selectSource(source.sourceId)"
          >
            <span class="base-ingest-panel__source-tab-name">{{ source.displayName }}</span>
            <span
              class="base-ingest-panel__badge base-ingest-panel__badge--compact"
              :class="`base-ingest-panel__badge--${source.status}`"
            >
              {{ sourceStatusLabel(source.status) }}
            </span>
          </button>
        </div>

        <section
          class="base-ingest-panel__section"
          :data-ingest-selected-source="selectedSource.sourceId"
        >
          <div class="base-ingest-panel__source-identity">
            <h3 class="base-ingest-panel__source-name">{{ selectedSource.displayName }}</h3>
            <span
              v-if="selectedSource.sourceLabel && selectedSource.sourceLabel !== selectedSource.sourceId"
              class="base-ingest-panel__mono base-ingest-panel__source-id"
            >
              {{ selectedSource.sourceId }}
            </span>
          </div>
          <p
            v-if="!selectedSource.isBound"
            class="base-ingest-panel__hint"
            data-ingest-unbound-notice="true"
          >
            {{ tIngest('base.ingest.source.unboundNotice') }}
          </p>
        </section>

        <section class="base-ingest-panel__section" data-ingest-section="rules">
          <div class="base-ingest-panel__section-header">
            <h3 class="base-ingest-panel__section-title">
              {{ tIngest('base.ingest.section.rules') }}
            </h3>
            <span class="base-ingest-panel__section-count">{{ selectedSource.rules.length }}</span>
          </div>

          <p v-if="selectedSource.rules.length === 0" class="base-ingest-panel__hint">
            {{ tIngest('base.ingest.rule.empty') }}
          </p>

          <ul v-else class="base-ingest-panel__rule-list">
            <li
              v-for="rule in selectedSource.rules"
              :key="rule.ruleId"
              class="base-ingest-panel__rule-card"
              :data-ingest-rule-id="rule.ruleId"
              :data-ingest-rule-status="rule.status"
            >
              <div class="base-ingest-panel__rule-head">
                <span class="base-ingest-panel__rule-name">{{ rule.name }}</span>
                <span class="base-ingest-panel__rule-meta">
                  <span class="base-ingest-panel__mono">
                    {{ tIngest('base.ingest.rule.revision', { revision: rule.revision }) }}
                  </span>
                  <span
                    class="base-ingest-panel__badge base-ingest-panel__badge--compact"
                    :class="`base-ingest-panel__badge--${rule.status}`"
                  >
                    {{ ruleStatusLabel(rule.status) }}
                  </span>
                </span>
              </div>

              <dl class="base-ingest-panel__facts">
                <div class="base-ingest-panel__fact-row">
                  <dt>{{ tIngest('base.ingest.rule.modeLabel') }}</dt>
                  <dd>{{ modeLabel(rule.mode) }}</dd>
                </div>
                <div class="base-ingest-panel__fact-row">
                  <dt>{{ tIngest('base.ingest.rule.matchLabel') }}</dt>
                  <dd>{{ matchColumnLabel(rule) }}</dd>
                </div>
                <div class="base-ingest-panel__fact-row">
                  <dt>{{ tIngest('base.ingest.rule.writableLabel') }}</dt>
                  <dd>{{ writableColumnsLabel(rule) }}</dd>
                </div>
              </dl>

              <p
                v-if="rule.invalidFieldIds.length > 0"
                class="base-ingest-panel__warning"
                role="status"
                data-ingest-rule-invalid="true"
              >
                {{
                  tIngest('base.ingest.rule.invalidFields', {
                    fields: rule.invalidFieldIds.join('、'),
                  })
                }}
              </p>

              <div v-if="rule.status !== 'unbound'" class="base-ingest-panel__rule-actions">
                <BaseButton
                  v-if="rule.status === 'draft'"
                  variant="tint"
                  size="sm"
                  :disabled="busy"
                  :data-ingest-rule-enable="rule.ruleId"
                  @click="void controller.enableRule(rule.ruleId)"
                >
                  {{ tIngest('base.ingest.rule.enable') }}
                </BaseButton>
                <BaseButton
                  v-else-if="rule.status === 'paused'"
                  variant="tint"
                  size="sm"
                  :disabled="busy"
                  :data-ingest-rule-enable="rule.ruleId"
                  @click="void controller.enableRule(rule.ruleId)"
                >
                  {{ tIngest('base.ingest.rule.resume') }}
                </BaseButton>
                <BaseButton
                  v-else-if="rule.status === 'enabled'"
                  variant="secondary"
                  size="sm"
                  :disabled="busy"
                  :data-ingest-rule-pause="rule.ruleId"
                  @click="void controller.pauseRule(rule.ruleId)"
                >
                  {{ tIngest('base.ingest.rule.pause') }}
                </BaseButton>
              </div>
              <p v-if="rule.status !== 'unbound'" class="base-ingest-panel__hint">
                {{ tIngest('base.ingest.rule.scopeHint') }}
              </p>
            </li>
          </ul>
        </section>

        <section
          v-if="selectedSource.isBound"
          class="base-ingest-panel__section"
          data-ingest-section="scope"
        >
          <h3 class="base-ingest-panel__section-title">
            {{ tIngest('base.ingest.section.scope') }}
          </h3>

          <div class="base-ingest-panel__action-row">
            <div class="base-ingest-panel__row-copy">
              <span class="base-ingest-panel__row-label">
                {{ tIngest('base.ingest.scope.pauseLabel') }}
              </span>
              <span class="base-ingest-panel__hint">
                {{
                  selectedSource.enabledRuleCount > 0
                    ? tIngest('base.ingest.scope.pauseHint', {
                        source: selectedSource.displayName,
                      })
                    : tIngest('base.ingest.scope.pausedAllHint')
                }}
              </span>
            </div>
            <BaseButton
              variant="secondary"
              size="sm"
              :disabled="busy || selectedSource.enabledRuleCount === 0"
              data-ingest-pause-source="true"
              @click="void controller.pauseSource(selectedSource.sourceId)"
            >
              {{ tIngest('base.ingest.scope.pauseButton') }}
            </BaseButton>
          </div>

          <div class="base-ingest-panel__action-row">
            <div class="base-ingest-panel__row-copy">
              <span class="base-ingest-panel__row-label">
                {{ tIngest('base.ingest.scope.unbindLabel') }}
              </span>
              <span class="base-ingest-panel__hint">
                {{
                  tIngest('base.ingest.scope.unbindHint', {
                    source: selectedSource.displayName,
                  })
                }}
              </span>
            </div>
            <BaseButton
              variant="secondary"
              tone="danger"
              size="sm"
              :disabled="busy"
              data-ingest-unbind-source="true"
              @click="controller.requestUnbindSource(selectedSource)"
            >
              {{ tIngest('base.ingest.scope.unbindButton') }}
            </BaseButton>
          </div>
        </section>

        <section
          v-if="selectedSource.columnLocks.length > 0"
          class="base-ingest-panel__section"
          data-ingest-section="locks"
        >
          <h3 class="base-ingest-panel__section-title">
            {{ tIngest('base.ingest.section.locks') }}
          </h3>
          <p class="base-ingest-panel__hint">{{ tIngest('base.ingest.locks.scopeHint') }}</p>
          <ul class="base-ingest-panel__lock-list">
            <li
              v-for="lock in selectedSource.columnLocks"
              :key="lock.fieldId"
              class="base-ingest-panel__toggle-row"
              :data-ingest-lock-field="lock.fieldId"
            >
              <div class="base-ingest-panel__row-copy">
                <span class="base-ingest-panel__row-label">{{ lock.label ?? lock.fieldId }}</span>
                <span class="base-ingest-panel__hint">{{ lockStateHint(lock) }}</span>
              </div>
              <Switch
                :model-value="lock.locked"
                :disabled="busy || !canToggleLocks"
                :ariaLabel="
                  tIngest('base.ingest.locks.toggleAria', {
                    column: lock.label ?? lock.fieldId,
                  })
                "
                :data-ingest-lock-switch="lock.fieldId"
                @update:model-value="next => controller.requestToggleColumnLock(lock, next)"
              />
            </li>
          </ul>
        </section>

        <section class="base-ingest-panel__section" data-ingest-section="batches">
          <div class="base-ingest-panel__section-header">
            <h3 class="base-ingest-panel__section-title">
              {{ tIngest('base.ingest.section.batches') }}
            </h3>
            <span class="base-ingest-panel__section-count">
              {{ tIngest('base.ingest.batches.count', { count: selectedSource.batches.length }) }}
            </span>
          </div>

          <p v-if="selectedSource.batches.length === 0" class="base-ingest-panel__hint">
            {{ tIngest('base.ingest.batches.empty') }}
          </p>

          <ul v-else class="base-ingest-panel__batch-list">
            <li
              v-for="batch in selectedSource.batches"
              :key="`${batch.provenance.ruleId}:${batch.batchId}`"
              class="base-ingest-panel__batch-item"
              :data-ingest-batch-id="batch.batchId"
            >
              <div class="base-ingest-panel__batch-head">
                <span class="base-ingest-panel__batch-rule">{{ batch.provenance.ruleName }}</span>
                <time
                  class="base-ingest-panel__batch-time"
                  :title="historyDateTime(batch.committedAt)"
                >
                  {{ historyTime(batch.committedAt) }}
                </time>
              </div>
              <div class="base-ingest-panel__batch-id base-ingest-panel__mono">
                {{ batch.batchId }}
              </div>
              <div class="base-ingest-panel__batch-summary">
                <span
                  v-if="batch.noData"
                  class="base-ingest-panel__badge base-ingest-panel__badge--compact base-ingest-panel__badge--draft"
                >
                  {{ tIngest('base.ingest.batches.noData') }}
                </span>
                <span v-else>
                  {{
                    tIngest('base.ingest.batches.summary', {
                      created: batch.createdCount,
                      updated: batch.updatedCount,
                      changed: batch.changedCount,
                      unchanged: batch.unchangedCount,
                    })
                  }}
                </span>
              </div>
              <p
                v-if="(batch.userOverwritesTotal ?? 0) > 0"
                class="base-ingest-panel__warning"
                data-ingest-batch-overwrites="true"
              >
                {{
                  tIngest('base.ingest.batches.overwrites', {
                    count: batch.userOverwritesTotal ?? 0,
                  })
                }}
              </p>
              <div class="base-ingest-panel__hint">{{ callerLabel(batch.provenance) }}</div>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <AlertDialog
      v-if="pendingUnbind"
      :visible="true"
      :is-confirmation="true"
      :is-dangerous-action="true"
      default-action="cancel"
      :title="tIngest('base.ingest.unbindDialog.title', { source: pendingUnbind.displayName })"
      :message="tIngest('base.ingest.unbindDialog.message')"
      :confirm-text="tIngest('base.ingest.unbindDialog.confirm')"
      :cancel-text="tIngest('base.ingest.unbindDialog.cancel')"
      data-ingest-unbind-dialog="true"
      @confirm="() => void controller.confirmUnbindSource()"
      @cancel="controller.cancelUnbindSource()"
      @close="controller.cancelUnbindSource()"
    />

    <AlertDialog
      v-if="pendingUnlock"
      :visible="true"
      :is-confirmation="true"
      :title="
        tGrid('base.grid.column.source.unlockTitle', {
          column: pendingUnlock.label ?? pendingUnlock.fieldId,
        })
      "
      :message="tGrid('base.grid.column.source.unlockMessage')"
      :confirm-text="tGrid('base.grid.column.source.unlockConfirm')"
      :cancel-text="tGrid('base.grid.column.source.unlockCancel')"
      data-ingest-unlock-dialog="true"
      @confirm="() => void controller.confirmUnlockColumnLock()"
      @cancel="controller.cancelUnlockColumnLock()"
      @close="controller.cancelUnlockColumnLock()"
    />
  </aside>
</template>
