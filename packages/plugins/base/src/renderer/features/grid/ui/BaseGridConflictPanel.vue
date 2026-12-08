<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridEditConflict } from '../functions/cellEditors';

const props = withDefaults(
  defineProps<{
    conflict: GridEditConflict;
    draft?: string;
    showDraft?: boolean;
    submitting?: boolean;
    variant?: 'floating' | 'embedded';
    openUpward?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    draft: '',
    showDraft: false,
    submitting: false,
    variant: 'floating',
    openUpward: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  useLatest: [];
  useMine: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    :class="
      variant === 'embedded'
        ? 'base-grid__popover-conflict'
        : ['base-grid__conflict-panel', { 'base-grid__conflict-panel--upward': openUpward }]
    "
    role="alert"
    data-conflict-panel="true"
  >
    <div class="base-grid__conflict-title">
      {{
        conflict.rowMissing
          ? tGrid('base.grid.conflict.titleMissing')
          : tGrid('base.grid.conflict.titleUpdated')
      }}
    </div>
    <div v-if="conflict.message" class="base-grid__conflict-message" data-conflict-message="true">
      {{ conflict.message }}
    </div>
    <div v-if="!conflict.rowMissing" class="base-grid__conflict-row">
      <span class="base-grid__conflict-label">{{ tGrid('base.grid.conflict.latestLabel') }}</span>
      <span class="base-grid__conflict-value" data-conflict-latest="true">
        {{ conflict.latestDisplay || tGrid('base.grid.conflict.emptyValue') }}
      </span>
    </div>
    <div v-if="showDraft" class="base-grid__conflict-row">
      <span class="base-grid__conflict-label">{{ tGrid('base.grid.conflict.draftLabel') }}</span>
      <span class="base-grid__conflict-value" data-conflict-draft="true">
        {{ draft || tGrid('base.grid.conflict.emptyValue') }}
      </span>
    </div>
    <!-- 紧凑浮层按钮按规范用 plain：左次要（用最新的），右主要（强调色 用我的）。 -->
    <div class="base-grid__conflict-actions">
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="submitting"
        data-conflict-action="use-latest"
        @click="emit('useLatest')"
      >
        {{ tGrid('base.grid.conflict.useLatest') }}
      </BaseButton>
      <BaseButton
        v-if="!conflict.rowMissing"
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="submitting"
        data-conflict-action="use-mine"
        @click="emit('useMine')"
      >
        {{ tGrid('base.grid.conflict.useMine') }}
      </BaseButton>
    </div>
  </div>
</template>
