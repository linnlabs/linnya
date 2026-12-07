<script setup lang="ts">
import type { BaseFilter, BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import {
  CommandBar,
  CustomTextInput,
  IconButton,
  TagChip,
  ToolbarButton,
  ToolbarGroup,
} from '@linnya/renderer-ui';
import {
  AppsIcon,
  ArrangeIcon,
  ChevronIcon,
  CloseIcon,
  FilterIcon,
  SearchIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  countFilterConditions,
  formatConditionSummary,
  isConditionGroup,
  normalizeFilterToBaseFilter,
} from '../functions/gridViewQuery';
import type { GridFindToolbarState } from '../orchestration/useGridFind';
import BaseGridFilterPopover from './BaseGridFilterPopover.vue';
import BaseGridSortGroupPopover from './BaseGridSortGroupPopover.vue';

const props = withDefaults(
  defineProps<{
    columns: readonly BaseGridColumn[];
    filter?: BaseView['filter'];
    sorts?: readonly BaseSort[];
    group?: BaseView['group'];
    findState?: GridFindToolbarState;
    translate?: GridTranslateFn;
  }>(),
  {
    filter: undefined,
    sorts: () => [],
    group: null,
    findState: () => ({
      open: false,
      query: '',
      loading: false,
      matchCount: 0,
      hasMore: false,
      activeIndex: -1,
      activeFlatRowIndex: null,
      unavailable: false,
    }),
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:filter': [filter: BaseFilter];
  'update:order': [order: BaseViewOrder];
  'update:group': [group: BaseView['group']];
  'find:open': [];
  'find:close': [];
  'find:query': [text: string];
  'find:next': [];
  'find:prev': [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

type OpenPopoverKind = 'filter' | 'sort' | 'group' | null;
const openPopover = ref<OpenPopoverKind>(null);
const anchorEl = ref<HTMLElement | null>(null);
const findInputRef = ref<{ focus: () => void } | null>(null);

const normalizedFilter = computed(() => normalizeFilterToBaseFilter(props.filter));
const filterCount = computed(() => countFilterConditions(normalizedFilter.value));
const sortCount = computed(() => props.sorts.length);

const activeGroupColumn = computed(() =>
  props.group ? props.columns.find(c => c.id === props.group?.columnId) ?? null : null
);

const conditionChips = computed(() => {
  const colById = new Map(props.columns.map(c => [c.id, c]));
  const items: { readonly key: string; readonly label: string; readonly termIndex: number }[] = [];
  normalizedFilter.value.terms.forEach((term, termIndex) => {
    if (isConditionGroup(term)) {
      const inner = term.terms
        .map(child => formatConditionSummary(child, colById.get(child.fieldId), props.translate))
        .join(term.kind === 'any' ? ' / ' : ' & ');
      if (inner) {
        items.push({ key: `g:${termIndex}`, label: `(${inner})`, termIndex });
      }
    } else {
      items.push({
        key: `c:${termIndex}`,
        label: formatConditionSummary(term, colById.get(term.fieldId), props.translate),
        termIndex,
      });
    }
  });
  return items;
});

const findCounterText = computed(() => {
  if (!props.findState.query.trim()) return '';
  if (props.findState.matchCount === 0) return tGrid('base.grid.find.noMatches');
  const current = props.findState.activeIndex >= 0 ? props.findState.activeIndex + 1 : 1;
  return formatGridMessage(
    props.translate,
    props.findState.hasMore ? 'base.grid.find.counterMore' : 'base.grid.find.counter',
    { current, total: props.findState.matchCount }
  );
});

function togglePopover(kind: Exclude<OpenPopoverKind, null>, event: MouseEvent): void {
  if (openPopover.value === kind) {
    openPopover.value = null;
    anchorEl.value = null;
    return;
  }
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!target) return;
  anchorEl.value = target;
  openPopover.value = kind;
}

function closePopover(): void {
  openPopover.value = null;
  anchorEl.value = null;
}

function removeFilterChip(termIndex: number): void {
  const terms = normalizedFilter.value.terms.filter((_, idx) => idx !== termIndex);
  emit('update:filter', { ...normalizedFilter.value, terms });
}

function toggleFindBar(): void {
  if (props.findState.open) {
    emit('find:close');
    return;
  }
  openPopover.value = null;
  emit('find:open');
  void nextTick(() => {
    findInputRef.value?.focus();
  });
}

function onFindKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.shiftKey) emit('find:prev');
    else emit('find:next');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('find:close');
  }
}
</script>

<template>
  <div class="base-grid-toolbar" data-base-grid-toolbar="true">
    <CommandBar :aria-label="tGrid('base.grid.toolbar.aria')" class="base-grid-toolbar__bar">
      <ToolbarGroup>
        <ToolbarButton
          :active="openPopover === 'filter' || filterCount > 0"
          :label="tGrid('base.grid.toolbar.filter')"
          data-toolbar-trigger="filter"
          @click="togglePopover('filter', $event)"
        >
          <FilterIcon class="base-grid-toolbar__btn-icon" />
          <span class="base-grid-toolbar__btn-text">{{ tGrid('base.grid.toolbar.filter') }}</span>
          <span v-if="filterCount > 0" class="base-grid-toolbar__badge" data-toolbar-badge="filter">
            {{ filterCount }}
          </span>
        </ToolbarButton>

        <ToolbarButton
          :active="openPopover === 'sort' || sortCount > 0"
          :label="tGrid('base.grid.toolbar.sort')"
          data-toolbar-trigger="sort"
          @click="togglePopover('sort', $event)"
        >
          <ArrangeIcon class="base-grid-toolbar__btn-icon" />
          <span class="base-grid-toolbar__btn-text">{{ tGrid('base.grid.toolbar.sort') }}</span>
          <span v-if="sortCount > 0" class="base-grid-toolbar__badge" data-toolbar-badge="sort">
            {{ sortCount }}
          </span>
        </ToolbarButton>

        <ToolbarButton
          :active="openPopover === 'group' || Boolean(activeGroupColumn)"
          :label="tGrid('base.grid.toolbar.group')"
          data-toolbar-trigger="group"
          @click="togglePopover('group', $event)"
        >
          <AppsIcon class="base-grid-toolbar__btn-icon" />
          <span class="base-grid-toolbar__btn-text">
            {{
              activeGroupColumn
                ? `${tGrid('base.grid.toolbar.group')}: ${activeGroupColumn.label}`
                : tGrid('base.grid.toolbar.group')
            }}
          </span>
        </ToolbarButton>
      </ToolbarGroup>

      <ToolbarGroup class="base-grid-toolbar__right">
        <div v-if="findState.open" class="base-grid-toolbar__find" data-toolbar-find-bar="true" @keydown="onFindKeydown">
          <CustomTextInput
            ref="findInputRef"
            class="base-grid-toolbar__find-input"
            size="compact"
            :model-value="findState.query"
            :placeholder="
              findState.unavailable
                ? tGrid('base.grid.find.unavailable')
                : tGrid('base.grid.find.placeholder')
            "
            :disabled="findState.unavailable"
            data-toolbar-find-input="true"
            @update:model-value="emit('find:query', $event)"
          />
          <span
            v-if="findCounterText"
            class="base-grid-toolbar__find-counter"
            data-toolbar-find-counter="true"
          >
            {{ findCounterText }}
          </span>
          <IconButton
            size="xs"
            variant="ghost"
            :disabled="findState.matchCount === 0"
            :label="tGrid('base.grid.find.prevAria')"
            data-toolbar-find-prev="true"
            @click="emit('find:prev')"
          >
            <ChevronIcon direction="up" />
          </IconButton>
          <IconButton
            size="xs"
            variant="ghost"
            :disabled="findState.matchCount === 0"
            :label="tGrid('base.grid.find.nextAria')"
            data-toolbar-find-next="true"
            @click="emit('find:next')"
          >
            <ChevronIcon direction="down" />
          </IconButton>
          <IconButton
            size="xs"
            variant="ghost"
            :label="tGrid('base.grid.find.closeAria')"
            data-toolbar-find-close="true"
            @click="emit('find:close')"
          >
            <CloseIcon />
          </IconButton>
        </div>

        <ToolbarButton
          v-else
          :label="tGrid('base.grid.toolbar.find')"
          data-toolbar-trigger="find"
          @click="toggleFindBar"
        >
          <SearchIcon class="base-grid-toolbar__btn-icon" />
          <span class="base-grid-toolbar__btn-text">{{ tGrid('base.grid.toolbar.find') }}</span>
        </ToolbarButton>
      </ToolbarGroup>
    </CommandBar>

    <div v-if="conditionChips.length > 0" class="base-grid-toolbar__chips" data-toolbar-filter-chips="true">
      <TagChip
        v-for="chip in conditionChips"
        :key="chip.key"
        :label="chip.label"
        removable
        @remove="removeFilterChip(chip.termIndex)"
      />
    </div>

    <BaseGridFilterPopover
      v-if="openPopover === 'filter' && anchorEl"
      :anchor-el="anchorEl"
      :filter="normalizedFilter"
      :columns="columns"
      :translate="translate"
      @update:filter="emit('update:filter', $event)"
      @close="closePopover"
    />

    <BaseGridSortGroupPopover
      v-if="(openPopover === 'sort' || openPopover === 'group') && anchorEl"
      :mode="openPopover"
      :anchor-el="anchorEl"
      :columns="columns"
      :sorts="sorts"
      :group="group"
      :translate="translate"
      @update:order="emit('update:order', $event)"
      @update:group="emit('update:group', $event)"
      @close="closePopover"
    />
  </div>
</template>
