import type { SubagentTypeContribution } from 'src/app-hosts/linnya/plugin-registry/types';

/**
 * 只有调用方没有传 subagent_type 时才使用 general。
 * 显式但无效的值通常意味着插件未注册或模型使用了过期类型，静默降级会把错误伪装成成功。
 */
export function resolveSubagentType(
  rawType: string | undefined,
  registeredTypes: readonly SubagentTypeContribution[]
): SubagentTypeContribution {
  if (rawType === undefined) {
    const general = registeredTypes.find(item => item.type === 'general');
    if (!general) {
      throw new Error('subagent: no builtin subagent types are available; use agent_name');
    }
    return general;
  }

  const match = registeredTypes.find(item => item.type === rawType);
  if (!match) {
    const availableTypes = registeredTypes.map(item => item.type).join(', ') || '(none)';
    throw new Error(
      `subagent: unknown subagent_type "${rawType}"; available types: ${availableTypes}`
    );
  }

  return match;
}
