/**
 * @file src/tools/agent_control/subrun/subagent/subagentTool.ts
 * @description Linnya 通用子 Agent 协作工具 facade。
 */

import { SubagentArgsSchema, SubagentResultSchema, type SubagentResult } from '@app/schemas';
import { getRegisteredSubagentTypes } from 'src/app-hosts/linnya/plugin-registry/registeredContributions';
import type { SubagentTypeContribution } from 'src/app-hosts/linnya/plugin-registry/types';
import type { CallableAgent } from 'src/app-hosts/linnya/context/agent/contracts';

import { BaseTool, type ToolContext, type ToolParameterSchema, type LinnyaToolSchemaContext } from '../../../types';
import { deriveSubagentStatus } from './functions/deriveSubagentStatus';
import { extractSubagentArtifactRefs } from './functions/extractSubagentArtifactRefs';
import { appendMentionedUserContext } from './functions/appendMentionedUserContext';
import { resolveSubagentTarget } from './functions/resolveSubagentTarget';
import { runRegisteredSubagent } from '../shared';

function listSubagentTypes(context?: LinnyaToolSchemaContext): SubagentTypeContribution[] {
  return getRegisteredSubagentTypes().filter(item =>
    (item.allowedCallerAgentIds === undefined ||
      (context?.callerAgentId !== undefined && item.allowedCallerAgentIds.includes(context.callerAgentId))) &&
    (context?.allowedSubagentTypes === undefined || context.allowedSubagentTypes.includes(item.type)));
}

function listCallableAgents(
  context?: Pick<LinnyaToolSchemaContext, 'callableAgents'>
): readonly CallableAgent[] {
  return context?.callableAgents ?? [];
}

function buildSubagentTypeLines(context?: LinnyaToolSchemaContext): string {
  return listSubagentTypes(context)
    .map(
      item =>
        `- **${item.type}**${item.type === 'general' ? ' (default)' : ''}: ${item.description}`
    )
    .join('\n');
}

function buildCallableAgentLines(
  context?: Pick<LinnyaToolSchemaContext, 'callableAgents'>,
  hasBuiltinTypes = true,
): string {
  const callable = listCallableAgents(context);
  if (callable.length === 0) return '';
  const targetInstruction = hasBuiltinTypes
    ? 'To call one, set agent_name instead of subagent_type.'
    : 'To call one, set agent_name.';
  return [
    // 不写后两句时，调用方会照通用交接要求另外规定做法和格式，盖过用户给那个 Agent 写的提示词。
    `Agents the user created. ${targetInstruction} When the user names one or writes @name, call it rather than doing the task yourself. Each already has its own instructions, skills and answer format: hand over the material and what the user asked for, and do not add how to do it or how to format the answer unless the user said so:`,
    ...callable.map(agent => `- **${agent.name}**: ${agent.description}`),
  ].join('\n');
}

function buildSubagentDescription(context?: LinnyaToolSchemaContext): string {
  const types = listSubagentTypes(context);
  const typeLines = buildSubagentTypeLines(context);
  const callableLines = buildCallableAgentLines(context, types.length > 0);
  const intro = types.length > 0
    ? `Create a specialized subagent to perform a subtask. Choose the right subagent_type for the task:\n\n${typeLines}`
    : 'Create a specialized subagent to perform a subtask.';
  return `${intro}${callableLines.length > 0 ? `\n\n${callableLines}` : ''}

Important:
- The subagent runs in an isolated executor (no persistence into the parent timeline).
- Leaf subagents cannot delegate. Registered coordinators can call only their admitted direct child types.
- Subagents automatically receive the admitted project/current-view environment, but not the parent conversation history or TaskState. The prompt is the sole task-semantic handoff; include the goal, task-specific inputs, allowed and forbidden sources/actions, and expected output. Pass on all applicable user restrictions; inherited command permissions do not replace task-specific restrictions.
- Prefer having the subagent return findings in its final answer, then compose the final output yourself.
- If durable output is needed, ask the subagent to create or edit Workspace files with write_file/edit_file. Several subagent calls in the same reply run at the same time, so give each one its own output path; writes to the same path overwrite each other.
- The tool returns \`status\` plus reusable \`artifacts\`: Workspace VFS inodes (\`workspace:<nodeId>\`), durable ToolOutput references (\`tool_output://blobs/<id>\`), and generated conversation images (\`conversation:/...\`). Read Workspace artifacts with \`read_file(inode=..., view="document")\`; read generated images with \`read_file(locator=...)\`; continue ToolOutput artifacts with \`tool_output_read(blob_id=...)\`.
`;
}

function buildSubagentParameters(context?: LinnyaToolSchemaContext): ToolParameterSchema {
  const validSubagentTypes = listSubagentTypes(context).map(item => item.type);
  const callableAgents = listCallableAgents(context);
  const hasBuiltinTypes = validSubagentTypes.length > 0;
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      description: {
        type: 'string',
        minLength: 1,
        description: '子任务简短描述（用于 UI/定位）。建议 3~12 个字。',
      },
      prompt: {
        type: 'string',
        minLength: 1,
        description:
          '子任务唯一语义交接：写明目标、任务专属输入或 Workspace 路径/inode、允许及禁止的来源/操作和预期输出，逐项传递适用的用户限制；项目、当前文档与文件清单由系统自动注入，不要依赖父会话历史或 TaskState。',
      },
      ...(hasBuiltinTypes
        ? {
            subagent_type: {
              type: 'string',
              minLength: 1,
              description: `子 Agent 类型。可选值：${validSubagentTypes.join(', ')}。默认 general。`,
              enum: validSubagentTypes,
            },
          }
        : {}),
      ...(callableAgents.length === 0
        ? {}
        : {
            agent_name: {
              type: 'string',
              minLength: 1,
              description: hasBuiltinTypes
                ? '用户创建的 Agent 名称，与 subagent_type 二选一。'
                : '用户创建的 Agent 名称。',
              enum: callableAgents.map(agent => agent.name),
            },
          }),
    },
    required: [
      'description',
      'prompt',
      ...(!hasBuiltinTypes && callableAgents.length > 0 ? ['agent_name'] : []),
    ],
  };
}

function formatSubagentOutcome(
  status: SubagentResult['data']['status'],
  description: string
): string {
  if (status === 'completed') return `subagent 子任务已完成：${description}`;
  if (status === 'partial') return `subagent 子任务部分完成：${description}`;
  if (status === 'cancelled') return `subagent 子任务已取消：${description}`;
  return `subagent 子任务失败：${description}`;
}

export class SubagentTool extends BaseTool {
  readonly name = 'subagent';
  /**
   * 同一次回复里相邻的多个 subagent 调用同时执行（组内上限由 Linnkit ToolNode 决定，默认 3）。
   * 每个 child 有自己的父工具调用身份与断点；写入冲突不加锁，由委派说明要求各写各的产物路径。
   * 本工具不能返回 requireUser / terminateRun / finalAnswer 控制，否则并行组按合同错误结算。
   */
  readonly parallel = true;

  readonly description = buildSubagentDescription();

  readonly parameters: ToolParameterSchema = buildSubagentParameters();

  getDescriptionForContext(context?: LinnyaToolSchemaContext): string {
    return buildSubagentDescription(context);
  }

  getParametersForContext(context?: LinnyaToolSchemaContext): ToolParameterSchema {
    return buildSubagentParameters(context);
  }

  protected override validateArguments(args: Record<string, unknown>) {
    const parsed = SubagentArgsSchema.safeParse(args);
    return parsed.success
      ? { success: true }
      : {
          success: false,
          error: parsed.error.issues
            .map(issue => `${issue.path.join('.')}: ${issue.message}`)
            .join('; '),
        };
  }

  getExecutionSummary(output: string): string {
    const { data } = SubagentResultSchema.parse(JSON.parse(output));
    if (data.status === 'completed') return `${data.description}：完成。`;
    if (data.status === 'partial') return `${data.description}：部分完成。`;
    if (data.status === 'cancelled') return `${data.description}：已取消。`;
    return `${data.description}：失败。`;
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const validation = this.validateArguments(args);
    if (!validation.success) {
      throw new Error(validation.error ?? 'subagent: invalid arguments');
    }
    const parsedArgs = SubagentArgsSchema.parse(args);

    const target = resolveSubagentTarget(parsedArgs, listSubagentTypes(context), context);

    /**
     * ChildRunInvoker 只接收一个 userMessage。description 同时属于子任务输入与父卡片身份，
     * 因此这里显式合并，不能只把 prompt 传给 child 后再从 metadata 补猜。
     * 用户点名的目标另附用户原话与引用；父卡片和 delegation 仍只保存当前 Agent 写的交接。
     */
    const handoff = [parsedArgs.description, parsedArgs.prompt].join('\n\n');
    const mentioned = context.mentionedAgents?.find(agent => agent.agent_id === target.agent?.id);
    const userMessage = mentioned && context.rawUserContent
      ? appendMentionedUserContext({
          handoff,
          agentName: mentioned.name,
          userMessage: context.rawUserContent,
          userQuote: context.userQuote,
        })
      : handoff;
    const result = await runRegisteredSubagent({
      context,
      promptKey: target.promptKey,
      description: parsedArgs.description,
      userMessage,
      delegation: { type: target.type, description: parsedArgs.description, prompt: parsedArgs.prompt },
      allowedSubagentTypes: target.allowedSubagentTypes,
      inheritEnvironment: target.inheritEnvironment,
      inheritTurns: target.inheritTurns,
      modelId: target.modelId,
      subrunSource: `tool:subagent:${target.type}`,
      subrunMetadata: {
        subagent_description: parsedArgs.description,
        subagent_type: target.type,
      },
    });

    const finalAnswer = result.finalAnswer;
    const finalAnswerTrimmed = finalAnswer.trim();
    const lastProgress = result.lastProgress?.trim() || undefined;
    const error = result.error?.trim() || undefined;
    const artifacts = extractSubagentArtifactRefs(result.events);
    const generatedImages = artifacts.filter(artifact => artifact.startsWith('conversation:'));
    const status = deriveSubagentStatus({
      cancelled: result.cancelled === true,
      error,
      finalAnswer,
      artifactCount: artifacts.length,
    });

    const observation = [
      formatSubagentOutcome(status, parsedArgs.description),
      `subagent_type=${target.type}`,
      ...(target.agent ? [`agent=${target.agent.name}`] : []),
      `status=${status}`,
      ...(artifacts.length > 0 ? [`artifacts=${artifacts.join(', ')}`] : []),
      ...(generatedImages.length > 0
        ? [
            'The user has not seen these generated images in a reply yet; to show them, include `![short description](conversation:/...)` in your reply.',
          ]
        : []),
      /**
       * 父 Agent 主要消费 observation；完整 child 过程由 subrun_trace 展示，Renderer 禁止
       * 从 final_answer 补造消息。超长 observation 的持久化和预览统一交给 ToolNode。
       */
      ...(finalAnswerTrimmed.length > 0 ? [`final_answer=\n${finalAnswerTrimmed}`] : []),
      ...(lastProgress ? [`last_progress=\n${lastProgress}`] : []),
      ...(error ? [`error=${error}`] : []),
    ].join('\n');

    const output: SubagentResult = {
      data: {
        description: parsedArgs.description,
        subagent_type: target.type,
        ...(target.agent ? { agent: target.agent } : {}),
        model_id: target.modelId,
        subrun_ids: [result.subrunId],
        status,
        final_answer: finalAnswer,
        artifacts,
        ...(lastProgress ? { last_progress: lastProgress } : {}),
        ...(error ? { error } : {}),
      },
      observation,
    };

    return JSON.stringify(SubagentResultSchema.parse(output), null, 2);
  }
}
