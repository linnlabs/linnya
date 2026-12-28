import { computed, type ComputedRef } from 'vue';
import { DEFAULT_PROMPT_KEY } from '@app/schemas';
import { useLocalization } from '@app/localization';
import { useUnifiedConversationAgentChoices } from '@/domains/conversation/features/agent-choice';
import { useActorDisplayNames } from '@/app/workflows/actor-names/useActorDisplayNames';
import type { CommentAgentDirectory } from '@/domains/comments';
import { useModelPurposeBindings } from '@/domains/model-configuration';

/**
 * 评论能交给谁、用什么模型。名单与新建对话能选的相同，模型遵循对话里该 Agent 的选择，
 * 名字与评论作者名同源：正文里的“@名字”和回复上的作者看起来必须是同一个人。
 */
export function useCommentAgentDirectory(): ComputedRef<CommentAgentDirectory> {
  const agentChoices = useUnifiedConversationAgentChoices();
  const names = useActorDisplayNames();
  const { effectivePrimaryModelId, effectivePrimaryReasoningEffort } = useModelPurposeBindings();
  const { t } = useLocalization();
  // 默认 Agent 在各处读取合同里是 null，交给后端时用它的注册表编号。
  const nameAgent = (agentId: string) => names.value.agentName(agentId === DEFAULT_PROMPT_KEY ? null : agentId);
  const choices = computed(() => [
    { agentId: DEFAULT_PROMPT_KEY, name: nameAgent(DEFAULT_PROMPT_KEY), isDefault: true },
    ...agentChoices.value
      .filter(choice => !choice.disabled && !choice.menuHidden)
      .map(({ agentId }) => ({ agentId, name: nameAgent(agentId), isDefault: false })),
  ]);
  return computed(() => {
    const modelId = effectivePrimaryModelId.value;
    const reasoningEffort = effectivePrimaryReasoningEffort.value;
    const available = agentChoices.value;
    return {
      choices: choices.value,
      modelForAgent(agentId: string) {
        const model = available.find(choice => choice.agentId === agentId)?.model;
        // 显式传入的主模型会覆盖角色锁定的模型。固定模型用自己的默认思考强度，由后端检查可用性。
        if (model?.kind === 'fixed') return { modelId: model.modelConfigId, reasoningEffort: null };
        return modelId === null ? null : { modelId, reasoningEffort };
      },
      modelMissingText: t({
        key: 'modelInference.oneShot.modelUnavailable',
        fallback: '暂无可用模型，请先在设置中添加或配置模型。',
      }),
      nameAgent,
    };
  });
}
