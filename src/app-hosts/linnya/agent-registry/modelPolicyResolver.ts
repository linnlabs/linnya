/**
 * @file src/app-hosts/linnya/agent-registry/modelPolicyResolver.ts
 *
 * @description
 * 模型选择策略解析器（仅用于后端）：把 AgentRegistry 中声明式的 modelPolicy
 * 转换为具体的 modelId（在具备足够上下文时）。
 *
 * 约束：
 * - 严禁使用 any；边界输入用 unknown/可选字段，并通过类型守卫收敛；
 * - 本模块只负责“解析策略”，不负责“如何获取上下文”。
 */

import type { AgentConfiguration } from './types';

export type ModelPolicyResolveContext = {
  /**
   * 按能力解析模型 ID（由调用方提供）
   *
   * 说明：
   * - 保持 resolver 无隐式依赖（不直接 import Model Catalog）；
   * - 调用方可用 registry.getModelsByCapability(...) 生成一个 resolverFn 传入。
   */
  resolveByCapability?: (capability: string) => string | undefined;
};

export function resolveModelIdFromPolicy(
  policy: AgentConfiguration['modelPolicy'] | undefined,
  ctx: ModelPolicyResolveContext
): string | undefined {
  if (!policy) return undefined;

  if (policy.kind === 'fixed') {
    const id = policy.modelId;
    return typeof id === 'string' && id.trim().length > 0 ? id.trim() : undefined;
  }

  // user_primary / user_auxiliary / inherit_parent / by_capability：
  // - 后端在这里没有“用户模型选择 store”的上下文；
  // - inherit_parent 只在 registered child-run 编排中结合父 ToolContext 解析；
  // - by_capability 需要结合 Model Catalog 才能解析，这里保持纯函数，不做隐式依赖。
  if (policy.kind === 'by_capability') {
    const resolverFn = ctx.resolveByCapability;
    return typeof resolverFn === 'function' ? resolverFn(policy.capability) : undefined;
  }
  return undefined;
}
