<template>
  <SettingsPage>
    <SettingsState
      v-if="store.loadState === 'loading' && !store.view"
      kind="loading"
      :message="settingsMessage('settings.agentSkill.loading')"
    />
    <SettingsState
      v-else-if="store.loadState === 'failed' && !store.view"
      kind="error"
      :message="settingsMessage('settings.agentSkill.unavailable')"
    >
      <template #action>
        <BaseButton
          variant="secondary"
          @click="load"
        >
          {{ settingsMessage('settings.agentSkill.retry') }}
        </BaseButton>
      </template>
    </SettingsState>

    <template v-if="store.view">
      <SettingsSection
        :title="settingsMessage('settings.agentSkill.prompt.title')"
        :description="settingsMessage('settings.agentSkill.prompt.description')"
      >
        <template #actions>
          <BaseButton
            variant="primary"
            data-testid="agent-skill-copy-prompt"
            @click="copyPrompt"
          >
            {{ settingsMessage(copied ? 'settings.agentSkill.prompt.copied' : 'settings.agentSkill.prompt.copy') }}
          </BaseButton>
        </template>
        <p
          class="agent-skill-prompt"
          data-testid="agent-skill-prompt"
        >{{ prompt }}</p>
        <p
          v-if="!store.view.entry.available"
          class="agent-skill-note"
        >
          {{ settingsMessage('settings.agentSkill.entryUnavailable') }}
        </p>
      </SettingsSection>

      <SettingsSection
        :title="settingsMessage('settings.agentSkill.install.title')"
        :description="settingsMessage('settings.agentSkill.install.description')"
      >
        <SettingsList class="agent-skill-list">
          <SettingsListRow
            v-for="row in rows"
            :key="row.agent.id"
            :title="row.agent.label"
            :meta="row.status"
          >
            <template
              v-if="row.action"
              #trailing
            >
              <BaseButton
                variant="secondary"
                :disabled="store.installing !== undefined"
                :data-testid="`agent-skill-install-${row.agent.id}`"
                @click="install(row.agent.id)"
              >
                {{ settingsMessage(row.action === 'update' ? 'settings.agentSkill.action.update' : 'settings.agentSkill.action.install') }}
              </BaseButton>
            </template>
          </SettingsListRow>
        </SettingsList>
        <SettingsFeedback
          v-if="failedAgent"
          kind="error"
          :message="settingsMessage('settings.agentSkill.installFailed', { agent: failedAgent.label, path: failedAgent.path })"
        />
      </SettingsSection>

      <SettingsSection :title="settingsMessage('settings.agentSkill.trust.title')">
        <ul class="agent-skill-trust">
          <li>{{ settingsMessage('settings.agentSkill.trust.access') }}</li>
          <li>{{ settingsMessage('settings.agentSkill.trust.review') }}</li>
          <li>{{ settingsMessage('settings.agentSkill.trust.approval') }}</li>
          <li>{{ settingsMessage('settings.agentSkill.trust.sameUser') }}</li>
        </ul>
      </SettingsSection>
    </template>
  </SettingsPage>
</template>

<script setup lang="ts">
import { BaseButton, useTimer } from '@linnya/renderer-ui';
import { computed, onMounted, ref } from 'vue';
import type { AgentSkillTargetId } from '@app/schemas/agent-skill';

import {
  SettingsFeedback,
  SettingsList,
  SettingsListRow,
  SettingsPage,
  SettingsSection,
  SettingsState,
} from '../../../ui/kit';
import { useSettingsLocalization } from '../../../ui/useSettingsLocalization';
import { buildAgentSetupCommand, presentAgentSkillRow } from '../functions/presentAgentSkillSetup';
import { installAgentSkill, loadAgentSkillSetup } from '../orchestration/agentSkillSetupActions';
import { useAgentSkillSetupStore } from '../store/agentSkillSetupStore';

const COPIED_HINT_MS = 2_000;

const store = useAgentSkillSetupStore();
const { settingsMessage } = useSettingsLocalization();
const copied = ref(false);
// “已复制”只显示片刻；useTimer 在组件卸载时自动取消。
const copiedHintTimer = useTimer();

const prompt = computed(() => (store.view
  ? settingsMessage('settings.agentSkill.prompt.text', { command: buildAgentSetupCommand(store.view.entry.path) })
  : ''));

const rows = computed(() => (store.view?.agents ?? []).map(agent => {
  const presentation = presentAgentSkillRow(agent);
  return {
    agent,
    action: presentation.action,
    status: settingsMessage(presentation.status, { agent: agent.label }),
  };
}));

const failedAgent = computed(() => store.view?.agents.find(agent => agent.id === store.installFailed));

function load(): void {
  void loadAgentSkillSetup();
}

function install(id: AgentSkillTargetId): void {
  void installAgentSkill(id);
}

async function copyPrompt(): Promise<void> {
  await navigator.clipboard.writeText(prompt.value);
  copied.value = true;
  copiedHintTimer.start(() => {
    copied.value = false;
  }, COPIED_HINT_MS);
}

onMounted(load);
</script>
