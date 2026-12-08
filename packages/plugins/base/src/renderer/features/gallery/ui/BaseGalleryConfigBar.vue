<script setup lang="ts">
import {
  CustomCheckbox,
  DropdownPanel,
  FilterMenu,
  ToolbarButton,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { OptionsIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import type { BaseGridColumn, GridTranslateFn } from '../../grid';
import {
  defaultGalleryTranslate,
  formatGalleryMessage,
  type GalleryMessageKey,
} from '../definitions/galleryMessages';
import type { BaseGalleryImageColumn } from '../definitions/galleryTypes';

const COVER_NONE_VALUE = '__none__';
const GROUP_NONE_VALUE = '__none__';

const props = withDefaults(
  defineProps<{
    imageColumns: readonly BaseGalleryImageColumn[];
    activeCoverColumn: BaseGalleryImageColumn | null;
    groupableColumns?: readonly BaseGridColumn[];
    activeGroupColumn?: BaseGridColumn | null;
    hasGroupsPort?: boolean;
    allColumns: readonly BaseGridColumn[];
    cardColumns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    groupableColumns: () => [],
    activeGroupColumn: null,
    hasGroupsPort: false,
    translate: defaultGalleryTranslate,
  }
);

const emit = defineEmits<{
  'update:coverColumnId': [columnId: string | null];
  'update:groupColumnId': [columnId: string | null];
  'update:cardColumnIds': [columnIds: readonly string[]];
}>();

function tGallery(
  key: GalleryMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGalleryMessage(props.translate, key, params);
}

const coverOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: COVER_NONE_VALUE, text: tGallery('base.gallery.coverNone') },
  ...props.imageColumns.map(col => ({ value: col.id, text: col.label })),
]);

const activeCoverValue = computed(() => props.activeCoverColumn?.id ?? COVER_NONE_VALUE);
const activeCoverText = computed<string | null>(() => props.activeCoverColumn?.label ?? null);

function onCoverSelect(value: string): void {
  emit('update:coverColumnId', value === COVER_NONE_VALUE ? null : value);
}

function onCoverClear(): void {
  emit('update:coverColumnId', null);
}

const groupOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: GROUP_NONE_VALUE, text: tGallery('base.gallery.groupNone') },
  ...props.groupableColumns.map(col => ({ value: col.id, text: col.label })),
]);
const activeGroupValue = computed(() => props.activeGroupColumn?.id ?? GROUP_NONE_VALUE);
const activeGroupText = computed<string | null>(() => props.activeGroupColumn?.label ?? null);

function onGroupSelect(value: string): void {
  emit('update:groupColumnId', value === GROUP_NONE_VALUE ? null : value);
}

function onGroupClear(): void {
  emit('update:groupColumnId', null);
}

const titleId = computed(() => props.allColumns[0]?.id ?? null);
const configurableColumns = computed(() =>
  props.allColumns.filter(
    col => col.id !== titleId.value && col.id !== props.activeCoverColumn?.id
  )
);
const selectedCardIds = computed(() => new Set(props.cardColumns.map(col => col.id)));

const fieldsOpen = ref(false);
const fieldsTriggerEl = ref<HTMLElement | null>(null);
const fieldsPanelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const fieldsFloatingEl = computed(() => fieldsPanelRef.value?.element ?? null);

const { style: anchoredStyle } = useAnchoredPosition({
  open: fieldsOpen,
  anchor: fieldsTriggerEl,
  floating: fieldsFloatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const fieldsPanelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

function toggleFieldsPopover(event: MouseEvent): void {
  if (fieldsOpen.value) {
    fieldsOpen.value = false;
    return;
  }
  const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!el) return;
  fieldsTriggerEl.value = el;
  fieldsOpen.value = true;
}

function toggleCardColumn(columnId: string): void {
  const nextIds = configurableColumns.value
    .filter(col =>
      col.id === columnId ? !selectedCardIds.value.has(col.id) : selectedCardIds.value.has(col.id)
    )
    .map(col => col.id);
  emit('update:cardColumnIds', nextIds);
}

function onDocumentMouseDown(event: MouseEvent): void {
  if (!fieldsOpen.value) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (fieldsTriggerEl.value?.contains(target)) return;
  if (fieldsFloatingEl.value && containsWithControlledPopups(fieldsFloatingEl.value, target)) {
    return;
  }
  fieldsOpen.value = false;
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: fieldsOpen,
  onEscape: () => {
    fieldsOpen.value = false;
  },
});
</script>

<template>
  <div class="base-gallery__config-bar" data-gallery-config-bar="true">
    <FilterMenu
      v-if="imageColumns.length > 0"
      :label="tGallery('base.gallery.coverLabel')"
      :value-text="activeCoverText"
      :active-text="
        activeCoverText
          ? `${tGallery('base.gallery.coverLabel')}：${activeCoverText}`
          : tGallery('base.gallery.coverLabel')
      "
      :clear-label="tGallery('base.gallery.coverClearAria')"
      :model-value="activeCoverValue"
      :options="coverOptions"
      menu-width="200px"
      data-gallery-cover-select="true"
      @update:model-value="onCoverSelect"
      @clear="onCoverClear"
    />

    <FilterMenu
      v-if="hasGroupsPort && groupableColumns.length > 0"
      :label="tGallery('base.gallery.groupLabel')"
      :value-text="activeGroupText"
      :active-text="
        activeGroupText
          ? `${tGallery('base.gallery.groupLabel')}：${activeGroupText}`
          : tGallery('base.gallery.groupLabel')
      "
      :clear-label="tGallery('base.gallery.groupClearAria')"
      :model-value="activeGroupValue"
      :options="groupOptions"
      menu-width="200px"
      data-gallery-group-select="true"
      @update:model-value="onGroupSelect"
      @clear="onGroupClear"
    />

    <div v-if="configurableColumns.length > 0" class="base-gallery__config-fields">
      <ToolbarButton
        :active="fieldsOpen"
        :label="tGallery('base.gallery.cardFieldsLabel')"
        data-gallery-fields-trigger="true"
        @click="toggleFieldsPopover"
      >
        <OptionsIcon class="base-gallery__btn-icon" />
        <span class="base-gallery__btn-text">
          {{ tGallery('base.gallery.cardFieldsCount', { count: cardColumns.length }) }}
        </span>
      </ToolbarButton>

      <Teleport to="body">
        <DropdownPanel
          v-if="fieldsOpen"
          ref="fieldsPanelRef"
          :show="true"
          direction="down"
          class="base-gallery__fields-popover"
          :style="fieldsPanelStyle"
          data-gallery-fields-popover="true"
        >
          <div
            v-for="col in configurableColumns"
            :key="col.id"
            class="base-gallery__field-toggle"
            :data-gallery-field-toggle="col.id"
            @click="toggleCardColumn(col.id)"
          >
            <CustomCheckbox :model-value="selectedCardIds.has(col.id)" />
            <span>{{ col.label }}</span>
          </div>
        </DropdownPanel>
      </Teleport>
    </div>
  </div>
</template>
