<!-- Agent 编辑页右栏的技能：触发器与“模型”“权限”同款，展开后是带“全选”的勾选列表，连续勾选时不收起。 -->
<template>
  <CustomSelect
    class="custom-agent-editor__select"
    min-width="240px"
    options-align="end"
    options-max-height="420px"
    use-portal-to-body
    :model-value="null"
    :options="[]"
    :trigger-aria-label="customAgentMessage('customAgents.editor.skills')"
    data-testid="custom-agent-skills"
  >
    <template #selected-value>
      <span class="selected-value">{{ summary }}</span>
    </template>
    <template #panel>
      <CustomAgentSkillsPanel
        :skills="skills"
        :available-names="availableNames"
        @change="value => emit('change', value)"
      />
    </template>
  </CustomSelect>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue';
import type { CustomAgentSkills } from '@app/schemas/custom-agents';
import { CustomSelect } from '@linnya/renderer-ui';
import { listAvailableSkills } from '@/domains/skills';
import CustomAgentSkillsPanel from './CustomAgentSkillsPanel.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{ readonly skills: CustomAgentSkills }>();
const emit = defineEmits<{ change: [skills: CustomAgentSkills] }>();

const { customAgentMessage } = useCustomAgentLocalization();
/** null 表示还没读到；读取失败时保持 null，不把已选技能误标成未安装。 */
const availableNames = shallowRef<readonly string[] | null>(null);

const summary = computed(() => {
  if (props.skills.mode === 'all') return customAgentMessage('customAgents.editor.skillsAll');
  if (props.skills.mode === 'none') return customAgentMessage('customAgents.editor.skillsNone');
  return customAgentMessage('customAgents.editor.skillsCount', { count: props.skills.names.length });
});

let mounted = true;
onMounted(() => {
  void listAvailableSkills()
    .then((skills) => {
      if (mounted) availableNames.value = skills.map(skill => skill.name);
    })
    .catch((error: unknown) => {
      console.warn('[custom-agents] 读取技能列表失败', error);
    });
});
onBeforeUnmount(() => {
  mounted = false;
});
</script>
