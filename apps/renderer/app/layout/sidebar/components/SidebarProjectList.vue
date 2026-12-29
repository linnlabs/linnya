<template>
  <div class="projects-section">
    <div class="section-header">
      <span class="section-title">{{ workspaceMessage('workspace.sidebar.section.projects') }}</span>
      <IconButton
        :label="workspaceMessage('workspace.sidebar.project.create')"
        class="projects-section__create"
        data-testid="sidebar-create-project"
        @click="$emit('create-project')"
      >
        <FolderAddIcon />
      </IconButton>
    </div>

    <div v-if="projects.length === 0" class="sidebar-empty-state">
      {{ workspaceMessage('workspace.sidebar.project.empty') }}
    </div>

    <template v-else>
      <div
        v-if="virtualWindow.beforeHeight > 0"
        class="sidebar-project-virtual-spacer"
        :style="{ height: `${virtualWindow.beforeHeight}px` }"
        aria-hidden="true"
      />

      <TransitionGroup
        name="sidebar-project-list"
        tag="div"
        class="sidebar-project-list"
      >
        <SidebarProjectGroup
          v-for="project in virtualWindow.items"
          :key="project.id"
          :ref="(instance) => observeExpandedGroup(project.id, instance)"
          :project="project"
          :is-expanded="isProjectExpanded(project.id)"
          :conversation-selection-enabled="isWorkspaceScene"
          @activate="$emit('project-chat-click', $event)"
          @open="$emit('open-project', $event)"
          @overview="$emit('open-project-overview', $event)"
          @edit="$emit('edit-project', $event)"
          @inbox-settings="$emit('open-project-inbox-settings', $event)"
          @delete="$emit('delete-project', $event)"
          @prefetch-conversations="$emit('project-conversation-prefetch', $event)"
          @conversation-selected="$emit('project-conversation-selected', $event)"
          @conversation-display-change="$emit('display-change')"
          @collapse-transition-start="$emit('collapse-transition-start')"
          @collapse-transition-end="$emit('collapse-transition-end')"
        />
      </TransitionGroup>

      <div
        v-if="virtualWindow.afterHeight > 0"
        class="sidebar-project-virtual-spacer"
        :style="{ height: `${virtualWindow.afterHeight}px` }"
        aria-hidden="true"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, type ComponentPublicInstance } from 'vue';
import { IconButton } from '@linnya/renderer-ui';
import { FolderAddIcon } from '@linnya/renderer-ui/icons';
import SidebarProjectGroup from '@/app/layout/sidebar/components/SidebarProjectGroup.vue';
import { computeVirtualProjectWindow } from '@/app/layout/sidebar/functions/projectListVirtualWindow';
import type { Project } from '@/domains/workspace/store';
import type { WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';

const props = defineProps<{
  projects: Project[];
  scrollTop: number;
  viewportHeight: number;
  isWorkspaceScene: boolean;
  isProjectExpanded: (projectId: string) => boolean;
  workspaceMessage: WorkspaceMessageResolver;
}>();

defineEmits<{
  'create-project': [];
  'display-change': [];
  'project-chat-click': [projectId: string];
  'open-project': [projectId: string];
  'open-project-overview': [projectId: string];
  'edit-project': [project: Project];
  'open-project-inbox-settings': [projectId: string];
  'delete-project': [projectId: string];
  'project-conversation-prefetch': [projectId: string];
  'project-conversation-selected': [projectId: string];
  'collapse-transition-start': [];
  'collapse-transition-end': [];
}>();

const measuredExpandedHeights = ref<Map<string, number>>(new Map());
const observedElements = new Map<string, HTMLElement>();
const projectIdByElement = new WeakMap<Element, string>();

const groupResizeObserver = typeof ResizeObserver === 'undefined'
  ? null
  : new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const projectId = projectIdByElement.get(entry.target);
        if (!projectId || !(entry.target instanceof HTMLElement)) continue;
        const height = entry.target.offsetHeight;
        if (height > 0 && measuredExpandedHeights.value.get(projectId) !== height) {
          measuredExpandedHeights.value.set(projectId, height);
          changed = true;
        }
      }
      if (changed) {
        measuredExpandedHeights.value = new Map(measuredExpandedHeights.value);
      }
    });

function resolveGroupElement(instance: Element | ComponentPublicInstance | null): HTMLElement | null {
  if (instance instanceof HTMLElement) return instance;
  const candidate = instance && '$el' in instance ? instance.$el : null;
  return candidate instanceof HTMLElement ? candidate : null;
}

function observeExpandedGroup(projectId: string, instance: Element | ComponentPublicInstance | null): void {
  const existing = observedElements.get(projectId);
  const element = props.isProjectExpanded(projectId) ? resolveGroupElement(instance) : null;
  if (existing === element) return;

  if (existing) {
    groupResizeObserver?.unobserve(existing);
    observedElements.delete(projectId);
  }
  if (element) {
    projectIdByElement.set(element, projectId);
    observedElements.set(projectId, element);
    groupResizeObserver?.observe(element);
    const height = element.offsetHeight;
    if (height > 0 && measuredExpandedHeights.value.get(projectId) !== height) {
      measuredExpandedHeights.value.set(projectId, height);
    }
  }
}

onBeforeUnmount(() => {
  groupResizeObserver?.disconnect();
  observedElements.clear();
});

const virtualWindow = computed(() => computeVirtualProjectWindow({
  projects: props.projects,
  scrollTop: props.scrollTop,
  viewportHeight: props.viewportHeight,
  isProjectExpanded: props.isProjectExpanded,
  measuredHeights: measuredExpandedHeights.value,
}));
</script>
