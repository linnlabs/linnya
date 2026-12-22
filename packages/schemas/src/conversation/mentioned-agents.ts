import { z } from 'zod';

const NonBlankTextSchema = z.string().refine(
  value => value.trim().length > 0 && value === value.trim(),
  { message: '不能为空或包含首尾空白' },
);

/** 用户自定义 Agent 的运行时身份 `custom:<编号>`；消息点名与定时任务共用这一份校验。 */
export const CustomAgentRuntimeIdSchema = z.string().refine(
  value => value.startsWith('custom:')
    && value.length > 'custom:'.length
    && value.trim() === value,
  { message: 'agent_id 必须是用户自定义 Agent 的运行时身份 custom:<编号>' },
);

/** 一条用户消息最多点名几个不同的用户 Agent；schema 与输入框 @ 上限共用。 */
export const MAX_MENTIONED_AGENTS = 3;

/** 用户输入框里点名的一位用户 Agent；name 是发送时的名字，agent_id 是稳定运行时身份。 */
export const MentionedAgentSchema = z.object({
  agent_id: CustomAgentRuntimeIdSchema,
  name: NonBlankTextSchema,
}).strict();

/** `user_input.metadata.mentioned_agents` 的唯一 wire schema。 */
export const MentionedAgentsSchema = z.array(MentionedAgentSchema).min(1).max(MAX_MENTIONED_AGENTS)
  .superRefine((agents, ctx) => {
    const seen = new Set<string>();
    agents.forEach((agent, index) => {
      if (!seen.has(agent.agent_id)) {
        seen.add(agent.agent_id);
        return;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [index, 'agent_id'],
        message: 'agent_id must be unique within one user input',
      });
    });
  });

export type MentionedAgent = z.infer<typeof MentionedAgentSchema>;
export type MentionedAgents = z.infer<typeof MentionedAgentsSchema>;
