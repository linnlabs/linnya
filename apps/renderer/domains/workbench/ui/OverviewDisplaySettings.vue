<template>
  <IconButton
    ref="button"
    size="md"
    :label="label"
    :active="open"
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-controls="open ? panelId : undefined"
    data-testid="workbench-display"
    @click="open = !open"
  >
    <OptionsIcon />
  </IconButton>
  <Teleport to="body">
    <DropdownPanel
      :id="panelId"
      ref="dropdown"
      :show="open"
      :style="panelStyle"
      class="workbench-display"
      role="dialog"
      tabindex="-1"
      :aria-label="label"
      @keydown.stop
      @keydown.esc.prevent="close()"
    >
      <div
        v-if="layouts.length"
        class="workbench-segments workbench-display__layout"
        role="group"
        :aria-label="t(page === 'activity' ? 'workbench.display.activityLayout' : 'workbench.display.layout')"
      >
        <button
          v-for="{ view, select, icon, active } in layouts"
          :key="view"
          type="button"
          class="workbench-segments__choice"
          :aria-pressed="active"
          :data-view="view"
          @click="select"
        >
          <component :is="icon" aria-hidden="true" />
          {{ t(`workbench.display.${view}`) }}
        </button>
      </div>
      <div v-if="page === 'needs' || page === 'projects'" class="workbench-display__row" data-setting="sort">
        <span>{{ t('workbench.display.sort') }}</span>
        <CustomSelect
          v-if="page === 'needs'"
          v-bind="selectProps"
          :trigger-aria-label="t('workbench.display.sort')"
          :model-value="display.needs.sort"
          :options="options(NEED_SORTS)"
          @update:model-value="sort => store.update({ needs: { ...display.needs, sort } })"
        />
        <CustomSelect
          v-else
          v-bind="selectProps"
          :trigger-aria-label="t('workbench.display.sort')"
          :model-value="display.projects.sort"
          :options="options(PROJECT_SORTS)"
          @update:model-value="sort => store.update({ projects: { ...display.projects, sort } })"
        />
      </div>
      <div v-if="page === 'needs'" class="workbench-display__row" data-setting="group">
        <span>{{ t('workbench.display.group') }}</span>
        <CustomSelect
          v-bind="selectProps"
          :trigger-aria-label="t('workbench.display.group')"
          :model-value="display.needs.group"
          :options="options(NEED_GROUPS)"
          @update:model-value="group => store.update({ needs: { ...display.needs, group } })"
        />
      </div>
      <div v-if="page !== 'inbox'" class="workbench-display__fields" role="group" :aria-label="t('workbench.display.fields')">
        <span>{{ t('workbench.display.fields') }}</span>
        <div class="workbench-display__chips">
          <button
            v-for="field in fields"
            :key="field.key"
            type="button"
            class="workbench-display__chip"
            :aria-pressed="field.shown"
            :data-field="field.key"
            @click="field.toggle"
          >
            {{ field.label }}
          </button>
        </div>
      </div>
      <div class="workbench-display__row workbench-display__start" data-setting="start">
        <span>{{ t('workbench.display.start') }}</span>
        <CustomSelect
          v-bind="selectProps"
          :trigger-aria-label="t('workbench.display.start')"
          :model-value="display.start"
          :options="options(START_PAGES)"
          @update:model-value="start => store.update({ start })"
        />
      </div>
      <BaseButton
        v-if="hasCustomDisplay(display, page)"
        class="workbench-display__reset"
        variant="plain"
        size="sm"
        data-testid="workbench-display-reset"
        @click="resetPage"
      >
        {{ t('workbench.display.reset') }}
      </BaseButton>
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import {
  BaseButton, CustomSelect, DropdownPanel, IconButton, containsWithControlledPopups,
  rendererUiOverlayLayer, useAnchoredPosition, useEscapeLayer,
} from '@linnya/renderer-ui';
import { BulletListIcon, GridIcon, OptionsIcon, TimelineIcon } from '@linnya/renderer-ui/icons';
import {
  ACTIVITY_FIELDS, ACTIVITY_VIEWS, DEFAULT_DISPLAY, NEED_FIELDS, NEED_GROUPS, NEED_SORTS, PROJECT_FIELDS, PROJECT_SORTS, PROJECT_VIEWS,
  START_PAGES, type OverviewPage,
} from '../definitions/overviewDisplay';
import { hasCustomDisplay } from '../functions/overviewDisplay';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ page: OverviewPage }>();
const { workbenchMessage: t } = useWorkbenchLocalization();
const store = useOverviewDisplayStore();
const display = computed(() => store.display);
const label = computed(() => t('workbench.display.title'));
const selectProps = { class: 'workbench-display__select', minWidth: '144px', optionsAlign: 'end', bordered: false } as const;

type Choice = typeof NEED_SORTS[number] | typeof PROJECT_SORTS[number] | typeof NEED_GROUPS[number] | typeof START_PAGES[number];
function options<T extends Choice>(values: readonly T[]) {
  return values.map(value => {
    const id: Choice = value;
    const text = id === 'needs' || id === 'projects' || id === 'activity' || id === 'inbox' ? t(`workbench.section.${id}`) : t(`workbench.display.${id}`);
    return { value, text, label: text };
  });
}

const layouts = computed(() => {
  const { projects, activity } = display.value;
  if (props.page === 'projects') return PROJECT_VIEWS.map(view => ({
    view, active: projects.view === view, icon: view === 'cards' ? GridIcon : BulletListIcon,
    select: () => store.update({ projects: { ...projects, view } }),
  }));
  if (props.page === 'activity') return ACTIVITY_VIEWS.map(view => ({
    view, active: activity.view === view, icon: view === 'timeline' ? TimelineIcon : BulletListIcon,
    select: () => store.update({ activity: { ...activity, view } }),
  }));
  return [];
});

const fields = computed(() => {
  const { needs, projects, activity } = display.value;
  // 步骤只画在一天的时间线上，长范围按工作量汇总，不区分是否结束。不起作用的选项不列出来。
  if (props.page === 'activity') return ACTIVITY_FIELDS.filter(key => key === 'outputs'
    || (activity.view === 'log' ? key === 'ended' : display.value.scale === 'day')).map(key => ({
    key, label: t(`workbench.field.${key}`), shown: activity.fields[key],
    toggle: () => store.update({ activity: { ...activity, fields: { ...activity.fields, [key]: !activity.fields[key] } } }),
  }));
  if (props.page === 'needs') return NEED_FIELDS.map(key => ({
    key, label: t(`workbench.field.${key}`), shown: needs.fields[key],
    toggle: () => store.update({ needs: { ...needs, fields: { ...needs.fields, [key]: !needs.fields[key] } } }),
  }));
  return PROJECT_FIELDS.map(key => ({
    key, label: key === 'needs' ? t('workbench.section.needs') : t(`workbench.field.${key}`), shown: projects.fields[key],
    toggle: () => store.update({ projects: { ...projects, fields: { ...projects.fields, [key]: !projects.fields[key] } } }),
  }));
});

function resetPage(): void {
  if (props.page === 'inbox') return;
  store.update({ [props.page]: DEFAULT_DISPLAY[props.page] });
  panel.value?.focus();
}

const button = useTemplateRef('button');
const dropdown = useTemplateRef('dropdown');
const trigger = computed(() => button.value?.element ?? null);
const panel = computed(() => dropdown.value?.element ?? null);
const panelId = useId();
const open = ref(false);
const { style } = useAnchoredPosition({
  anchor: trigger, floating: panel, open,
  placement: () => ({ side: 'bottom', align: 'end', gap: 8 }),
});
const panelStyle = computed(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));

function close(): void {
  open.value = false;
  trigger.value?.focus();
}
useEscapeLayer({ active: open, onEscape: close });

// 选择器菜单会移到 body，须在选项卸载前判定点击归属，才能连续修改多项设置。
watch(open, (shown, _, onCleanup) => {
  if (!shown) return;
  function outside(event: Event): void {
    if (!(event.target instanceof Node) || trigger.value?.contains(event.target)) return;
    if (panel.value && containsWithControlledPopups(panel.value, event.target)) return;
    open.value = false;
  }
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
  });
  void nextTick(() => panel.value?.focus());
});
</script>
