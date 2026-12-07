<script setup lang="ts">
import type { BaseChoiceDisplay } from '@plugin/base/shared';
import {
  DropdownPanel,
  NavList,
  NavListItem,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import {
  ArrangeIcon,
  BulletListIcon,
  CheckmarkIcon,
  ConvertIcon,
  DeleteIcon,
  EditIcon,
  EyeIcon,
  FilterIcon,
  ImageIcon,
  OptionsIcon,
  RefreshIcon,
  SettingsIcon,
  TextIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch, type CSSProperties } from 'vue';
import {
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  isChoiceDisplayColumnType,
  resolveColumnChoiceDisplay,
  type GridColumnMenuActionId,
  type GridColumnMenuActionItem,
  type GridColumnMenuQueryActionId,
  type GridColumnMenuQueryActionItem,
} from '../functions/gridColumnMenu';
import type { GridOpenColumnMenu } from '../orchestration/useGridColumnMenu';
import type { GenerationHeaderState } from '../orchestration/useGridGeneration';

export type GridColumnGenerationAction =
  | 'createText'
  | 'createImage'
  | 'run'
  | 'configure'
  | 'stop'
  | 'retry';

const props = withDefaults(
  defineProps<{
    openMenu: GridOpenColumnMenu | null;
    queryActions?: readonly GridColumnMenuQueryActionItem[];
    columnActions: readonly GridColumnMenuActionItem[];
    hiddenColumns: readonly BaseGridColumn[];
    canChangeChoiceDisplay?: boolean;
    canCreateAiColumn?: boolean;
    hasGenerationPort?: boolean;
    generationHeaderState?: GenerationHeaderState | null;
    translate?: GridTranslateFn;
  }>(),
  {
    queryActions: () => [],
    canChangeChoiceDisplay: false,
    canCreateAiColumn: false,
    hasGenerationPort: false,
    generationHeaderState: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  selectQueryAction: [action: GridColumnMenuQueryActionId];
  selectColumnAction: [action: GridColumnMenuActionId];
  selectChoiceDisplay: [choiceDisplay: BaseChoiceDisplay];
  selectGenerationAction: [action: GridColumnGenerationAction];
  restoreHiddenColumn: [columnId: string];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const isOpen = computed(() => props.openMenu !== null);
const anchorEl = computed(() => props.openMenu?.anchorEl ?? null);
const floatingEl = computed(() => panelRef.value?.element ?? null);

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: anchorEl,
  floating: floatingEl,
  open: isOpen,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: props.openMenu?.kind === 'hidden' ? ('end' as const) : ('start' as const),
    gap: 4,
    padding: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

function closeAndRestoreFocus(): void {
  const trigger = props.openMenu?.anchorEl;
  emit('close');
  if (trigger?.isConnected) {
    void nextTick(() => trigger.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: isOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closeAndRestoreFocus();
  },
});

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (panelRef.value?.element?.contains(target)) return;
  if (props.openMenu?.anchorEl.contains(target)) return;
  emit('close');
}

watch(
  isOpen,
  (open, _prev, onCleanup) => {
    if (!open || typeof document === 'undefined') return;
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    });
  },
  { immediate: true }
);
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isOpen"
      class="base-grid__column-menu"
      :style="panelStyle"
      data-column-menu-panel="true"
    >
      <template v-if="openMenu?.kind === 'column'">
        <NavList
          role="menu"
          :aria-label="tGrid('base.grid.column.menuAria', { column: openMenu.column.label })"
        >
          <template v-if="hasGenerationPort && openMenu.column.generation">
            <NavListItem
              v-if="generationHeaderState?.isRunning && !generationHeaderState?.isStopping"
              role="menuitem"
              data-column-menu-generation="stop"
              @click="emit('selectGenerationAction', 'stop')"
            >
              <template #icon><RefreshIcon /></template>
              {{ tGen('base.grid.generation.menuStop') }}
            </NavListItem>
            <NavListItem
              v-else-if="
                !generationHeaderState?.isRunning && (generationHeaderState?.failedCount ?? 0) > 0
              "
              role="menuitem"
              data-column-menu-generation="retry"
              @click="emit('selectGenerationAction', 'retry')"
            >
              <template #icon><RefreshIcon /></template>
              {{
                tGen('base.grid.generation.menuRetryFailed', {
                  count: generationHeaderState?.failedCount ?? 0,
                })
              }}
            </NavListItem>
            <NavListItem
              role="menuitem"
              data-column-menu-generation="run"
              @click="emit('selectGenerationAction', 'run')"
            >
              <template #icon><RefreshIcon /></template>
              {{ tGen('base.grid.generation.menuRun') }}
            </NavListItem>
            <NavListItem
              role="menuitem"
              data-column-menu-generation="configure"
              @click="emit('selectGenerationAction', 'configure')"
            >
              <template #icon><SettingsIcon /></template>
              {{ tGen('base.grid.generation.menuConfigure') }}
            </NavListItem>
            <div class="base-grid__column-menu-divider" role="separator" />
          </template>

          <template v-if="queryActions.length > 0">
            <NavListItem
              v-for="item in queryActions"
              :key="item.id"
              role="menuitem"
              :active="Boolean(item.active)"
              :data-column-menu-query="item.id"
              @click="emit('selectQueryAction', item.id)"
            >
              <template #icon>
                <ArrangeIcon v-if="item.id === 'sortAsc' || item.id === 'sortDesc'" />
                <FilterIcon v-else-if="item.id === 'filterBy'" />
                <BulletListIcon v-else />
              </template>
              {{ item.label }}
            </NavListItem>
            <div
              v-if="columnActions.length > 0 || (canChangeChoiceDisplay && isChoiceDisplayColumnType(openMenu.column.type))"
              class="base-grid__column-menu-divider"
              role="separator"
            />
          </template>

          <NavListItem
            v-for="item in columnActions"
            :key="item.id"
            role="menuitem"
            :class="{ 'base-grid__menu-item--danger': item.danger }"
            :data-column-menu-action="item.id"
            @click="emit('selectColumnAction', item.id)"
          >
            <template #icon>
              <EditIcon v-if="item.id === 'rename'" />
              <SettingsIcon v-else-if="item.id === 'format'" />
              <OptionsIcon v-else-if="item.id === 'options'" />
              <ConvertIcon v-else-if="item.id === 'changeType'" />
              <EyeIcon v-else-if="item.id === 'hide'" :visible="false" />
              <DeleteIcon v-else />
            </template>
            {{ item.label }}
          </NavListItem>

          <template
            v-if="canChangeChoiceDisplay && isChoiceDisplayColumnType(openMenu.column.type)"
          >
            <div class="base-grid__column-menu-divider" role="separator" />
            <div class="base-grid__column-menu-heading">
              {{ tGrid('base.grid.column.menu.choiceDisplayTitle') }}
            </div>
            <NavListItem
              role="menuitemradio"
              :aria-checked="resolveColumnChoiceDisplay(openMenu.column) === 'symbol_text'"
              :active="resolveColumnChoiceDisplay(openMenu.column) === 'symbol_text'"
              data-column-menu-choice-display="symbol_text"
              @click="emit('selectChoiceDisplay', 'symbol_text')"
            >
              <template #icon>
                <CheckmarkIcon
                  v-if="resolveColumnChoiceDisplay(openMenu.column) === 'symbol_text'"
                />
              </template>
              {{ tGrid('base.grid.column.menu.choiceDisplaySymbolText') }}
            </NavListItem>
            <NavListItem
              role="menuitemradio"
              :aria-checked="resolveColumnChoiceDisplay(openMenu.column) === 'tag'"
              :active="resolveColumnChoiceDisplay(openMenu.column) === 'tag'"
              data-column-menu-choice-display="tag"
              @click="emit('selectChoiceDisplay', 'tag')"
            >
              <template #icon>
                <CheckmarkIcon v-if="resolveColumnChoiceDisplay(openMenu.column) === 'tag'" />
              </template>
              {{ tGrid('base.grid.column.menu.choiceDisplayTag') }}
            </NavListItem>
          </template>

          <template v-if="canCreateAiColumn">
            <div class="base-grid__column-menu-divider" role="separator" />
            <div class="base-grid__column-menu-heading">
              {{ tGen('base.grid.generation.menuSection') }}
            </div>
            <NavListItem
              role="menuitem"
              data-column-menu-generation="createText"
              @click="emit('selectGenerationAction', 'createText')"
            >
              <template #icon><TextIcon /></template>
              {{ tGen('base.grid.generation.menuCreateText') }}
            </NavListItem>
            <NavListItem
              role="menuitem"
              data-column-menu-generation="createImage"
              @click="emit('selectGenerationAction', 'createImage')"
            >
              <template #icon><ImageIcon /></template>
              {{ tGen('base.grid.generation.menuCreateImage') }}
            </NavListItem>
          </template>
        </NavList>
      </template>

      <template v-else-if="openMenu?.kind === 'hidden'">
        <div class="base-grid__column-menu-heading">
          {{ tGrid('base.grid.column.restoreHiddenTitle') }}
        </div>
        <NavList role="menu" :aria-label="tGrid('base.grid.column.restoreHiddenTitle')">
          <NavListItem
            v-for="col in hiddenColumns"
            :key="col.id"
            role="menuitem"
            :data-restore-column-id="col.id"
            @click="emit('restoreHiddenColumn', col.id)"
          >
            <template #icon>
              <EyeIcon :visible="true" />
            </template>
            {{ col.label }}
          </NavListItem>
        </NavList>
      </template>
    </DropdownPanel>
  </Teleport>
</template>
