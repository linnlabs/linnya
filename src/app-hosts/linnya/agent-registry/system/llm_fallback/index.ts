/**
 * @file src/app-hosts/linnya/agent-registry/system/llm_fallback/index.ts
 *
 * @description
 * 系统级 LLM 兜底策略（单一真实来源）：
 * - Graph 运行时使用的模型降级顺序与 Agent 默认选模分开。
 * - 一次性调用始终使用按用途选定的模型，不读取这份名单。
 * - 但同样要求：**所有硬编码模型 id 必须集中到 agent-registry 体系内**，便于统一管理/审计。
 */

/**
 * 降级聊天模型优先级（按偏好从高到低）
 *
 * 约束：
 * - 这里只是“优先级名单”，最终是否可用仍由调用侧检查 enabled/api_key/provider 等。
 */
export const LLM_FALLBACK_CHAT_MODEL_PREFERRED_ORDER: readonly string[] = [
  // 优先：系统默认的 GPT
  'gpt-5.2',
  // 再其次：常见直连/国内可用模型
  'deepseek-chat',
  'deepseek-reasoner',
  'glm-4.5-air',
];
