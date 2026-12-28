<!-- 技能勾选列表的内容：搜索、全选、逐项勾选。 -->
<template>
  <div class="custom-agent-skills" role="group" :aria-label="customAgentMessage('customAgents.editor.skills')">
    <CustomTextInput
      ref="searchRef"
      class="custom-agent-skills__search"
      v-model="query"
      type="search"
      size="compact"
      :placeholder="customAgentMessage('customAgents.editor.searchSkills')"
      :aria-label="customAgentMessage('customAgents.editor.searchSkills')"
    >
      <template #icon><SearchIcon /></template>
    </CustomTextInput>
    <!-- 搜索时不给“全选”：容易误以为只全选搜到的几项。 -->
    <CustomCheckbox
      v-if="!query.trim()"
      :model-value="skills.mode === 'all'"
      :class-names="rowClassNames"
      data-testid="custom-agent-skills-all"
      @update:model-value="emit('change', toggleAllCustomAgentSkills(skills))"
    >
      <span class="custom-agent-skills__name">{{ customAgentMessage('customAgents.editor.skillsSelectAll') }}</span>
    </CustomCheckbox>
    <div v-if="!query.trim() && choices.length > 0" class="custom-agent-skills__divider" />
    <div class="custom-agent-skills__list" data-linnya-scrollbar="medium">
      <CustomCheckbox
        v-for="choice in visibleChoices"
        :key="choice.name"
        :model-value="choice.checked"
        :class-names="rowClassNames"
        @update:model-value="emit('change', toggleCustomAgentSkill(skills, choice.name, availableNames))"
      >
        <span class="custom-agent-skills__name" :class="{ 'is-missing': choice.missing }">
          {{ choice.missing ? customAgentMessage('customAgents.editor.skillUninstalled', { name: choice.name }) : choice.name }}
        </span>
      </CustomCheckbox>
      <p v-if="query.trim() && visibleChoices.length === 0" class="custom-agent-skills__empty">
        {{ customAgentMessage('customAgents.editor.noMatchingSkills') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { CustomAgentSkills } from '@app/schemas/custom-agents';
import { CustomCheckbox, CustomTextInput, matchesSearchQuery, type CustomCheckboxClassNames } from '@linnya/renderer-ui';
import { SearchIcon } from '@linnya/renderer-ui/icons';
import {
  listCustomAgentSkillChoices,
  toggleAllCustomAgentSkills,
  toggleCustomAgentSkill,
} from '../functions/customAgentSkillSelection';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly skills: CustomAgentSkills;
  readonly availableNames: readonly string[] | null;
}>();
const emit = defineEmits<{ change: [skills: CustomAgentSkills] }>();

const { customAgentMessage } = useCustomAgentLocalization();
const rowClassNames: CustomCheckboxClassNames = Object.freeze({ root: 'custom-agent-skills__row', item: 'custom-agent-skills__item' });
const query = ref('');
const choices = computed(() => listCustomAgentSkillChoices(props.skills, props.availableNames));
const visibleChoices = computed(() => choices.value.filter(choice => matchesSearchQuery([choice.name], query.value)));

const searchRef = ref<InstanceType<typeof CustomTextInput> | null>(null);
onMounted(() => searchRef.value?.focus());
</script>
