<script setup lang="ts">
import { computed, reactive } from 'vue';
import {
  BaseButton,
  DETAIL_PANE_CLASSES,
  NavList,
  NavListItem,
  TagChip,
} from '@linnya/renderer-ui';
import { LinkIcon } from '@linnya/renderer-ui/icons';
import { resolveOptionColorTokens, type GridTranslateFn } from '../../grid';
import {
  formatRecordDetailMessage,
  type RecordDetailMessageKey,
} from '../definitions/recordDetailMessages';
import type { BaseRecordDetailBacklinkItem } from '../definitions/recordDetailTypes';
import { BACKLINK_GROUP_PREVIEW, groupBacklinks } from '../functions/recordDetailFields';
import { formatDetailTime } from '../functions/formatDetailTime';

const props = defineProps<{
  items: readonly BaseRecordDetailBacklinkItem[];
  error: string | null;
  translate: GridTranslateFn;
}>();
const emit = defineEmits<{ open: [item: BaseRecordDetailBacklinkItem] }>();
const expanded = reactive(new Set<string>());
const groups = computed(() => groupBacklinks(props.items));
function t(key: RecordDetailMessageKey, params?: Record<string, string | number>) {
  return formatRecordDetailMessage(props.translate, key, params);
}
function toggle(key: string) {
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
}
</script>

<template>
  <section :class="DETAIL_PANE_CLASSES.section" data-detail-section="backlinks">
    <h3 :class="DETAIL_PANE_CLASSES.label">
      {{ t('base.detail.backlinksSection') }}
      <span
        v-if="items.length"
        :class="DETAIL_PANE_CLASSES.labelCount"
        data-detail-backlinks-count="true"
        >{{ items.length }}</span
      >
    </h3>
    <p v-if="error" :class="DETAIL_PANE_CLASSES.note" role="alert">{{ error }}</p>
    <template v-else>
      <section
        v-for="group in groups"
        :key="group.key"
        class="base-record-detail__backlink-group"
        :data-detail-backlink-group="group.key"
      >
        <h4 class="base-record-detail__backlink-heading">
          {{
            group.tableName
              ? t('base.detail.backlinkCrossTableMeta', {
                  table: group.tableName,
                  field: group.fieldLabel,
                })
              : group.fieldLabel
          }}
          <span :class="DETAIL_PANE_CLASSES.labelCount">{{ group.items.length }}</span>
        </h4>
        <p v-if="group.staleSince !== null" class="base-record-detail__backlink-stale">
          {{
            t('base.detail.backlinkStaleLine', {
              count: group.staleCount,
              time: formatDetailTime(group.staleSince),
            })
          }}
        </p>
        <NavList :aria-label="group.fieldLabel">
          <NavListItem
            v-for="item in expanded.has(group.key)
              ? group.items
              : group.items.slice(0, BACKLINK_GROUP_PREVIEW)"
            :key="item.rowId"
            :disabled="!item.navigable"
            :data-detail-backlink-row="item.rowId"
            :data-detail-backlink-table="item.source?.containerId"
            @click="emit('open', item)"
          >
            <template #icon><LinkIcon /></template>
            {{ item.title }}
            <template #trailing>
              <span
                v-if="item.staleSince !== null"
                class="base-record-detail__backlink-stale"
                :data-linnya-tooltip="
                  t('base.detail.backlinkStaleTip', { time: formatDetailTime(item.staleSince) })
                "
                >{{ t('base.detail.backlinkStale') }}</span
              >
              <TagChip
                v-if="item.side?.color"
                :label="item.side.text"
                :background-color="resolveOptionColorTokens(item.side.color).bg"
                text-color="var(--color-text-primary)"
              />
              <span
                v-else-if="item.side"
                class="base-record-detail__backlink-meta"
                :title="item.side.text"
                >{{ item.side.text }}</span
              >
            </template>
          </NavListItem>
        </NavList>
        <BaseButton
          v-if="group.items.length > BACKLINK_GROUP_PREVIEW"
          variant="plain"
          size="sm"
          :aria-expanded="expanded.has(group.key)"
          @click="toggle(group.key)"
        >
          {{
            expanded.has(group.key)
              ? t('base.detail.backlinkShowLess')
              : t('base.detail.backlinkShowAll', { count: group.items.length })
          }}
        </BaseButton>
      </section>
    </template>
  </section>
</template>
