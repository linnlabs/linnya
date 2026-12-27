import { createPinia, setActivePinia } from 'pinia';
import { computed, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import type { LocalizedTextResolver } from '@/app/plugins/functions/pluginContributionPresentation';
import { CONVERSATION_MESSAGE_FALLBACKS } from '../../definitions/conversationMessageCatalog';
import type { ConversationMessageResolver } from '../../definitions/conversationMessages';
import { useConversationState } from '../../store/conversationState';
import {
  registerUserAgentDirectoryPort,
  type UserAgentDirectoryPort,
  type UserAgentEntry,
} from '../user-agents';
import { buildConversationAgentChoices } from './functions/buildConversationAgentChoices';
import { useActiveAgentChoice } from './orchestration/useActiveAgentChoice';

const message: ConversationMessageResolver = (key, params) => {
  let template: string = CONVERSATION_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

const translate: LocalizedTextResolver = text => typeof text === 'string' ? text : text.fallback;

function makePickerSnapshot(availableModelId: string): ModelPickerSnapshot {
  return {
    providers: [
      {
        provider_id: 'openai',
        display_name: 'OpenAI',
        brand_id: 'openai',
        brand_display_name: 'OpenAI',
        picker_enabled: true,
        credential_available: true,
        models: [
          {
            materialized: true,
            model_config_id: availableModelId,
            provider_model_id: availableModelId,
            display_name: 'GPT-5',
            capabilities: ['chat'],
            picker_enabled: true,
            runtime_available: true,
            image_input: true,
          },
        ],
      },
    ],
    custom_models: [],
  } as unknown as ModelPickerSnapshot;
}

describe('useActiveAgentChoice（用户 Agent 接手、已删除与固定模型）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    registerUserAgentDirectoryPort(null);
  });

  it('接手用户 Agent 与固定模型：锁住模型并给出提示；取消接手后恢复未锁定状态', () => {
    const state = useConversationState();
    const convId = state.createConversation({ id: 'c1', title: '测试', autoActivate: true });
    state.setConversationSelectedAgent(convId, ConversationSelectedAgentIdSchema.parse('custom:review'));

    const userAgents = ref<readonly UserAgentEntry[]>([
      {
        agentId: 'custom:review',
        name: '审稿',
        description: '给文章挑毛病',
        icon: { kind: 'text', text: '审' },
        color: { background: 'rose', tone: 'soft', glyph: null },
        projectIds: ['p1'],
        model: { kind: 'fixed', modelConfigId: 'model-gpt5' },
        permissionCap: 'inherit',
      },
    ]);
    const directory: UserAgentDirectoryPort = {
      agents: computed(() => userAgents.value),
      ready: computed(() => true),
      projects: computed(() => []),
      resolveDeletedAgentName: vi.fn(async () => null),
    };
    registerUserAgentDirectoryPort(directory);
    const choices = computed(() => buildConversationAgentChoices({
      pluginChoices: [],
      userAgents: userAgents.value,
      translate,
    }));

    const active = useActiveAgentChoice({
      choices,
      isInputDisabled: ref(false),
      conversationMessage: message,
      modelPickerSnapshot: ref(makePickerSnapshot('model-gpt5')),
    });

    expect(active.activeAgentChoiceId.value).toBe('custom:review');
    expect(active.activeAgentChoicePillText.value).toBe('审稿');
    expect(active.isActiveAgentChoiceUnavailable.value).toBe(false);
    expect(active.fixedModelState.value).toEqual({
      locked: true,
      modelConfigId: 'model-gpt5',
      available: true,
      displayText: 'GPT-5',
      tooltip: '由“审稿”指定',
      agentName: '审稿',
      rawAgentId: 'review',
    });
    expect(active.activeAgentSendBlock.value).toEqual({ blocked: false });

    // 取消接手后恢复用户原有模型选择（不再锁定）。
    state.setConversationSelectedAgent(convId, null);
    expect(active.activeAgentChoiceId.value).toBeNull();
    expect(active.fixedModelState.value).toEqual({ locked: false });
  });

  it('名录尚未就绪时不闪“已不可用”；就绪后查到已删除名并拦截发送', async () => {
    const state = useConversationState();
    const convId = state.createConversation({ id: 'c2', title: '测试', autoActivate: true });
    state.setConversationSelectedAgent(convId, ConversationSelectedAgentIdSchema.parse('custom:deleted-1'));

    const ready = ref(false);
    const resolveDeletedAgentName = vi.fn(async () => '审稿');
    const directory: UserAgentDirectoryPort = {
      agents: computed(() => []),
      ready: computed(() => ready.value),
      projects: computed(() => []),
      resolveDeletedAgentName,
    };
    registerUserAgentDirectoryPort(directory);

    const active = useActiveAgentChoice({
      choices: computed(() => []),
      isInputDisabled: ref(false),
      conversationMessage: message,
      modelPickerSnapshot: ref(null),
    });

    expect(active.isActiveAgentChoicePending.value).toBe(true);
    expect(active.isActiveAgentChoiceUnavailable.value).toBe(false);
    expect(active.activeAgentChoicePillText.value).toBeNull();

    ready.value = true;
    await nextTick();
    await vi.waitFor(() => { expect(active.activeAgentChoicePillText.value).toBe('审稿 已删除'); });

    expect(active.isActiveAgentChoiceUnavailable.value).toBe(true);
    expect(active.activeAgentSendBlock.value).toEqual({
      blocked: true,
      kind: 'deleted',
      message: '“审稿”已删除，请取消或换一个。',
    });
  });

  it('固定模型已不可用时显示“模型不可用”，并在发送前拦下且给出“去修改”目标', () => {
    const state = useConversationState();
    const convId = state.createConversation({ id: 'c3', title: '测试', autoActivate: true });
    state.setConversationSelectedAgent(convId, ConversationSelectedAgentIdSchema.parse('custom:review'));

    const userAgents = ref<readonly UserAgentEntry[]>([
      {
        agentId: 'custom:review',
        name: '审稿',
        description: '给文章挑毛病',
        icon: { kind: 'text', text: '审' },
        color: { background: 'rose', tone: 'soft', glyph: null },
        projectIds: [],
        model: { kind: 'fixed', modelConfigId: 'model-removed' },
        permissionCap: 'inherit',
      },
    ]);
    const directory: UserAgentDirectoryPort = {
      agents: computed(() => userAgents.value),
      ready: computed(() => true),
      projects: computed(() => []),
      resolveDeletedAgentName: vi.fn(async () => null),
    };
    registerUserAgentDirectoryPort(directory);
    const choices = computed(() => buildConversationAgentChoices({
      pluginChoices: [],
      userAgents: userAgents.value,
      translate,
    }));

    const active = useActiveAgentChoice({
      choices,
      isInputDisabled: ref(false),
      conversationMessage: message,
      modelPickerSnapshot: ref(makePickerSnapshot('model-gpt5')),
    });

    expect(active.fixedModelState.value).toEqual({
      locked: true,
      modelConfigId: 'model-removed',
      available: false,
      displayText: '模型不可用',
      tooltip: '由“审稿”指定',
      agentName: '审稿',
      rawAgentId: 'review',
    });
    expect(active.activeAgentSendBlock.value).toEqual({
      blocked: true,
      kind: 'fixed_model_unavailable',
      message: '“审稿”用的模型不可用',
      actionLabel: '去修改',
      rawAgentId: 'review',
    });
  });

});
