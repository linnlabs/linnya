<template>
  <section class="plugin-store-detail">
    <section class="plugin-store-detail-hero" aria-labelledby="plugin-store-detail-title">
      <div class="plugin-store-detail-hero-main">
        <div class="plugin-store-detail-title-line">
          <span class="plugin-store-plugin-symbol">
            <component
              :is="icon"
              class="plugin-store-plugin-symbol-component"
              role="img"
              :aria-label="pluginStoreMessage('pluginStore.pluginIcon.ariaLabel', { pluginName: detail.meta.name })"
            />
          </span>
          <h1 id="plugin-store-detail-title">{{ detail.meta.name }}</h1>
          <TagChip
            class="plugin-store-state-chip"
            :class="`is-${chip.tone}`"
            :label="chip.label"
            :class-names="{ label: 'plugin-store-state-chip-label' }"
          />
        </div>
        <p>{{ detail.meta.description }}</p>
        <p v-if="detail.runtimeUnavailable">{{ pluginStoreMessage('pluginStore.reason.runtimeUnavailable') }}</p>
        <p v-if="detail.data?.status === 'legacy'">{{ presentation.formatLegacyStorageNotice(detail.data.bytes) }}</p>
      </div>

      <div class="plugin-store-detail-actions">
        <PluginActionControls
          v-bind="actionControls"
          @cancel="emit('cancel')"
          @toggle="emit('toggle', $event)"
          @update="emit('update')"
          @install="emit('install')"
        />
      </div>
    </section>

    <div
      v-if="installSummary"
      class="plugin-store-install-status"
      role="status"
    >
      <div class="plugin-store-install-line">
        <span>{{ presentation.resolveInstallPhaseText(detail, installSummary) }}</span>
        <span v-if="installSummary.ratio !== null" class="plugin-store-install-percent">
          {{ Math.round(installSummary.ratio * 100) }}%
        </span>
      </div>
      <PluginInstallProgress
        v-if="installSummary.ratio !== null"
        :ratio="installSummary.ratio"
        :plugin-name="detail.meta.name"
      />
      <p class="plugin-store-install-hint">{{ presentation.resolveBackgroundHint(installSummary) }}</p>
    </div>
    <p
      v-else-if="outcome?.kind === 'cancelled'"
      class="plugin-store-install-status plugin-store-install-hint"
      role="status"
    >
      {{ pluginStoreMessage('pluginStore.remote.cancelled') }}
    </p>
    <p
      v-else-if="outcome?.kind === 'failed'"
      class="plugin-store-install-status plugin-store-install-error"
      role="alert"
    >
      {{ presentation.resolveFailureMessage(detail, outcome.error) }}
    </p>

    <section v-if="detail.details?.length" class="plugin-store-detail-section">
      <h2>{{ pluginStoreMessage('pluginStore.section.introduction') }}</h2>
      <div class="plugin-store-detail-copy">
        <p v-for="line in detail.details" :key="line">
          {{ line }}
        </p>
      </div>
    </section>

    <section v-if="detail.skills?.length" class="plugin-store-detail-section">
      <h2>{{ buildCapabilitySectionTitle('skill', detail.skills.length, presentation.pluginStoreText) }}</h2>
      <PluginCapabilityList :items="detail.skills" />
    </section>

    <section v-if="detail.agents?.length" class="plugin-store-detail-section">
      <h2>{{ buildCapabilitySectionTitle('agent', detail.agents.length, presentation.pluginStoreText) }}</h2>
      <PluginCapabilityList :items="detail.agents" />
    </section>

    <PluginDataPanel
      v-if="detail.data || detail.dataMeasurement"
      :data="detail.data"
      :measurement="detail.dataMeasurement"
      :locale="currentLocale"
      :can-delete="detail.data?.canDelete ?? false"
      @delete="emit('deleteData')"
      @retry="emit('retryData')"
      @stop="emit('stopData')"
      @reveal="emit('revealData')"
      @measure="emit('measureData', $event)"
    />

    <section
      class="plugin-store-detail-footer"
      :aria-label="pluginStoreMessage('pluginStore.section.infoManagement')"
    >
      <div class="plugin-store-detail-facts">
        <div class="plugin-store-detail-fact">
          <span>{{ pluginStoreMessage('pluginStore.fact.version') }}</span>
          <strong>{{ detail.meta.version }}</strong>
        </div>
        <div class="plugin-store-detail-fact">
          <span>{{ pluginStoreMessage('pluginStore.fact.developer') }}</span>
          <strong>{{ detail.meta.developer }}</strong>
        </div>
        <div v-if="remoteSizeText" class="plugin-store-detail-fact">
          <span>{{ pluginStoreMessage('pluginStore.fact.size') }}</span>
          <strong>{{ remoteSizeText }}</strong>
        </div>
        <div v-else-if="detail.sizeBytes !== undefined" class="plugin-store-detail-fact">
          <span>{{ pluginStoreMessage('pluginStore.fact.size') }}</span>
          <strong>{{ presentation.pluginStoreText.formatBytes(detail.sizeBytes) }}</strong>
        </div>
        <button
          v-if="detail.homepage"
          class="plugin-store-detail-fact is-link"
          type="button"
          @click="emit('openHomepage', detail.homepage)"
        >
          <span>{{ pluginStoreMessage('pluginStore.fact.homepage') }}</span>
          <strong>{{ pluginStoreMessage('pluginStore.fact.open') }}</strong>
        </button>
      </div>

      <div v-if="presentation.canUninstall(detail)" class="plugin-store-detail-danger-zone">
        <ActionButtons
          class="plugin-store-uninstall-action"
          :primary-button-attributes="{ class: 'plugin-store-uninstall-button' }"
          :is-primary-action-disabled="busy"
          primary-variant="danger"
          :show-secondary-action="false"
          @primary-click="emit('uninstall')"
        >
          <template #primary-content>
            <DeleteIcon class="plugin-store-uninstall-icon" />
            <span>{{ pluginStoreMessage('pluginStore.action.uninstall') }}</span>
          </template>
        </ActionButtons>
      </div>
    </section>

    <p v-for="note in runtimeNotes" :key="note" class="plugin-store-install-hint plugin-store-runtime-note">
      {{ note }}
    </p>

    <section
      v-if="visibleReleaseNotes.length"
      class="plugin-store-detail-section plugin-store-release-section"
    >
      <div class="plugin-store-release-header">
        <h2>{{ pluginStoreMessage('pluginStore.section.releaseNotes') }}</h2>
        <LinkButton
          v-if="hasHiddenReleaseNotes"
          class="plugin-store-release-toggle"
          tone="muted"
          :aria-expanded="releaseNotesExpanded"
          @click="emit('toggleReleaseNotes')"
        >
          {{ releaseNotesToggleLabel }}
          <template #trailing>
            <ChevronIcon
              class="plugin-store-release-toggle-icon"
              :direction="releaseNotesExpanded ? 'up' : 'down'"
              aria-hidden="true"
            />
          </template>
        </LinkButton>
      </div>
      <ol class="plugin-store-release-list">
        <li v-for="note in visibleReleaseNotes" :key="note.version">
          <div class="plugin-store-release-heading">
            <strong>{{ note.version }}</strong>
            <span v-if="note.title">{{ note.title }}</span>
          </div>
          <p v-if="note.description">{{ note.description }}</p>
        </li>
      </ol>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import type { PluginStoreDetail } from '@app/schemas';
import { useLocalization } from '@app/localization';
import { ChevronIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { ActionButtons, LinkButton, TagChip } from '@linnya/renderer-ui';
import {
  buildCapabilitySectionTitle,
  resolveRemoteInstallable,
  resolveRemoteSizeText,
  resolveRuntimeNotes,
} from '../functions/pluginStoreDetailPresentation';
import PluginActionControls from './PluginActionControls.vue';
import PluginCapabilityList from './PluginCapabilityList.vue';
import PluginDataPanel from './PluginDataPanel.vue';
import PluginInstallProgress from './PluginInstallProgress.vue';
import { usePluginStorePresentation } from './usePluginStorePresentation';

const props = defineProps<{
  detail: PluginStoreDetail;
  icon: Component;
  /** 页面正在操作它，或 Host 正在为它做远程安装。 */
  busy: boolean;
  releaseNotesExpanded: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  toggle: [enabled: boolean];
  update: [];
  install: [];
  uninstall: [];
  deleteData: [];
  retryData: [];
  stopData: [];
  revealData: [];
  measureData: [paused: boolean];
  openHomepage: [url: string | undefined];
  toggleReleaseNotes: [];
}>();

const presentation = usePluginStorePresentation();
const { pluginStoreMessage } = presentation;
const { currentLocale } = useLocalization();

const chip = computed(() => presentation.resolveChip(props.detail));
const actionControls = computed(() => presentation.resolveActionControls(props.detail, 'detail', props.busy));
const installSummary = computed(() => presentation.installSummaryFor(props.detail.meta.id));
const outcome = computed(() => presentation.outcomeFor(props.detail.meta.id));
const remoteInstallable = computed(() =>
  resolveRemoteInstallable(props.detail, presentation.remoteItemFor(props.detail.meta.id))
);
const remoteSizeText = computed(() => resolveRemoteSizeText(remoteInstallable.value, presentation.pluginStoreText));
const runtimeNotes = computed(() => resolveRuntimeNotes(remoteInstallable.value, presentation.pluginStoreText));

const allReleaseNotes = computed(() => props.detail.releaseNotes ?? []);
const visibleReleaseNotes = computed(() =>
  props.releaseNotesExpanded ? allReleaseNotes.value : allReleaseNotes.value.slice(0, 1)
);
const hasHiddenReleaseNotes = computed(() => allReleaseNotes.value.length > 1);
const releaseNotesToggleLabel = computed(() => (
  props.releaseNotesExpanded
    ? pluginStoreMessage('pluginStore.release.collapse')
    : pluginStoreMessage('pluginStore.release.expandAll')
));
</script>
