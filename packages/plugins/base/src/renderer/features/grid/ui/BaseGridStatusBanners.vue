<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import type { GridInvalidReferenceNotice } from '../functions/gridColumnMenu';

export interface GridStatusBannerModel {
  readonly isError: boolean;
  readonly text: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly secondaryLabel?: string;
  readonly onSecondaryAction?: () => void;
}

defineProps<{
  invalidReferenceNotices: readonly GridInvalidReferenceNotice[];
  statusBanner: GridStatusBannerModel | null;
}>();
</script>

<template>
  <div
    v-if="invalidReferenceNotices.length > 0"
    class="base-grid__invalid-refs"
    role="status"
    data-invalid-references="true"
  >
    <p
      v-for="item in invalidReferenceNotices"
      :key="item.key"
      class="base-grid__invalid-ref-item"
      :data-invalid-ref-usage="item.usage"
    >
      {{ item.message }}
    </p>
  </div>
  <div
    v-if="statusBanner"
    class="base-grid__status-bar"
    :class="{ 'base-grid__status-bar--error': statusBanner.isError }"
    :role="statusBanner.isError ? 'alert' : 'status'"
  >
    <span class="base-grid__status-text">{{ statusBanner.text }}</span>
    <span class="base-grid__status-actions">
      <BaseButton variant="ghost" size="sm" @click="statusBanner.onAction">
        {{ statusBanner.actionLabel }}
      </BaseButton>
      <BaseButton
        v-if="statusBanner.secondaryLabel && statusBanner.onSecondaryAction"
        variant="ghost"
        size="sm"
        @click="statusBanner.onSecondaryAction"
      >
        {{ statusBanner.secondaryLabel }}
      </BaseButton>
    </span>
  </div>
</template>
