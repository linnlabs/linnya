import { computed, type ComputedRef } from 'vue';
import type { CommentAuthorNameResolver } from '@/domains/comments';
import { resolveKnownReviewAgentName, useReviewStore } from '@/domains/editor/features/Review';
import { useEditorLocalization } from '@/domains/editor/ui/useEditorLocalization';
import { useActorDisplayNames } from './useActorDisplayNames';

// 只有文档面板需要解析审阅角色。页头也用通用作者名，不应因此提前载入编辑器。
/** 旧评论或默认 Agent 在正文里可能只存了这些默认名字；无 agentId 时按当前默认 Agent 名显示。 */
const DEFAULT_AGENT_STORED_NAMES = new Set(['Linnya', 'Linnya Agent', 'default', 'AI']);

/**
 * 评论作者的显示名：
 * - 审阅内置与自建角色按编号取当前角色名（内置角色随语言切换）；
 * - 对话与插件 Agent 与项目概览、文档历史同名；
 * - 认不出的编号交给评论界面回退到评论里存下的名字；
 * - 旧评论缺少编号但存了角色名时保留存下的名字；编号和角色名都没有时显示当前默认 Agent 名。
 */
export function useCommentAuthorName(): ComputedRef<CommentAuthorNameResolver> {
  const names = useActorDisplayNames();
  const reviewStore = useReviewStore();
  const { editorMessage } = useEditorLocalization();
  return computed(() => {
    const { agentName } = names.value;
    const reviewAgents = reviewStore.availableAgents;
    const defaultAgentName = agentName(null);
    return author => {
      if (author.kind !== 'agent') return null;
      const storedName = author.name.trim();
      if (author.agentId === null) {
        return !storedName || DEFAULT_AGENT_STORED_NAMES.has(storedName) ? defaultAgentName : null;
      }
      const reviewName = resolveKnownReviewAgentName(author.agentId, reviewAgents, editorMessage);
      if (reviewName) return reviewName;
      const registeredName = agentName(author.agentId);
      if (registeredName !== author.agentId) return registeredName;
      return storedName ? null : defaultAgentName;
    };
  });
}
