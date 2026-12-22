import { computed, type ComputedRef } from 'vue';
import { DEFAULT_PROMPT_KEY } from '@app/schemas';
import { useLocalization } from '@app/localization';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { useActorDisplayNames } from '@/app/workflows/actor-names/useActorDisplayNames';
import type { CommentAgentDirectory } from '@/domains/comments';
import { useModelPurposeBindings } from '@/domains/model-configuration';

/**
 * 评论能交给谁、用什么模型。名单与新建对话能选的相同，模型是输入框当前生效的那个，
 * 名字与评论作者名同源：正文里的“@名字”和回复上的作者看起来必须是同一个人。
 */
export function useCommentAgentDirectory(): ComputedRef<CommentAgentDirectory> {
  const agentChoices = useConversationAgentChoices();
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
    return {
      choices: choices.value,
      model: modelId === null ? null : { modelId, reasoningEffort: effectivePrimaryReasoningEffort.value },
      modelMissingText: t({
        key: 'modelInference.oneShot.modelUnavailable',
        fallback: '暂无可用模型，请先在设置中添加或配置模型。',
      }),
      nameAgent,
    };
  });
}
