/**
 * @file packages/plugins/knowledge/src/backend/agents/deep-search/index.ts
 * @description Deep Search Agent 定义
 *
 * 说明：
 * - AgentRegistry 不承载“对外暴露”语义；该 agent 随知识库插件 contribution 注册与撤销
 * - 工具白名单仅包含 3 个工具：浅搜索、阅读、结果物化（用于约束调用能力边界）
 */

import type { AgentDefinition } from '@plugin/backend/agentRegistry';
import { buildPrompt } from '@plugin/backend/agentRegistry';
import { PromptKeys } from '@app/schemas';
import { DEEP_SEARCH_AGENT_PROMPT, DEEP_SEARCH_PROMPT_KEY } from './prompt';

/**
 * Deep Search Agent 工具白名单（严格限制）
 *
 * 说明：
 * - search_in_knowledgebase: 浅搜索工具（不暴露 deep_search 参数，根本避免递归）
 * - knowledge_read: 阅读文档内容
 * - assemble_documents: 结果组装工具（接收子 Agent 已筛选的 doc_id+block_id，输出结构化 kept）
 */
const DEEP_SEARCH_AGENT_TOOLS = [
  'search_in_knowledgebase',
  'knowledge_read',
  'assemble_documents',
] as const;

/**
 * Deep Search Agent 配置常量
 */
export const DEEP_SEARCH_CONFIG = {
  /** 子 Agent 最大步数（防止无限循环） */
  // 🔥 注意：maxSteps 统计的是“节点切换次数”，一次工具调用往往会消耗多次切换（llm→tool→llm...）
  MAX_STEPS: 30,
  /** 初始召回数量 */
  // 经验值：过大的初始召回会显著增加噪音与输出体积；默认收敛为 10，仍保留足够覆盖面供子 Agent 多轮检索。
  CANDIDATE_TOP_K: 10,
  /** 最终输出数量 */
  FINAL_TOP_K: 10,
} as const;

function buildSystemPrompt(): string {
  return buildPrompt(DEEP_SEARCH_AGENT_PROMPT, {
  });
}

/**
 * Deep Search Agent Definition
 */
export const DEEP_SEARCH_AGENT_DEFINITION: AgentDefinition = {
  id: DEEP_SEARCH_PROMPT_KEY,
  promptKey: PromptKeys.DEEP_SEARCH,
  defaultMode: 'agent',
  displayName: '知识库深度搜索',
  // 只由别的运行派出，没有领取和交付任务的工具，不能作为负责人。
  assignable: false,
  description: 'Deep Search Agent（知识库深度搜索）',
  config: {
    contextPolicy: {
      profileId: 'agent',
      toolHistory: { strategy: 'per-run', keepLatestRuns: 2 },
      systemReminder: { enabledRuleIds: ['max_steps_force_final_answer', 'last_steps_hint'] },
    },
    enableTools: true,
    availableTools: DEEP_SEARCH_AGENT_TOOLS,
    /**
     * 深度搜索沿用发起它的那次运行的模型（与网页深度搜索、通用子任务相同）。
     *
     * 这里曾固定为 Linnya Cloud 的一个模型；Cloud 模型移除后，固定的模型不存在，
     * 每次深度搜索都在子运行接纳时被拒。现在只有用户自己配置的模型可用，
     * 而父运行正在用的那个一定存在且能调用工具。代价是深度搜索按用户当前模型计费。
     */
    modelPolicy: { kind: 'inherit_parent' },
    // 不需要知识库 ID，由父 Agent 传递上下文
    preferredModelCapability: 'tool_calling',
    /**
     * 同一父 run 最多 2 次深度搜索（大量 token 消耗的确定性闸门）。由 Host 持久 admission 事务计数：
     * 并行调用与暂停恢复都不会越过；超额由 knowledge_search 识别后降级为浅搜索。
     */
    maxCallsPerParentRun: 2,
    // 收尾策略：主产物来自 assemble_documents；在仍能执行 ToolNode 时收缩到该最终工具。
    stepPolicy: {
      kind: 'force_tools',
      forcedTools: ['assemble_documents'],
      lastStepsHintThreshold: 3,
    },
    /**
     * 🔔 SystemReminder（子 Agent 定制）
     *
     * 中文备注：
     * - deep_search 是工具内部子 Agent，不具备 subagent 工具，因此不启用“发起协作”相关提醒；
     * - 仅保留与步数收尾相关的提醒，避免噪音干扰子 Agent 收敛。
     */
  },
  task: {
    systemPromptBuilder: buildSystemPrompt,
  },
  // 无需 integrations，子 Agent 不走标准请求流程
};

export default DEEP_SEARCH_AGENT_DEFINITION;
