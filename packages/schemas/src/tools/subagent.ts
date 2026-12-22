import { z } from 'zod';

import { ToolOutputBlobIdSchema } from './tool-output-read';
import { ConversationFileLocatorSchema, WorkspaceFileLocatorSchema } from '../file-locator';

const NonEmptyStringSchema = z.string().trim().min(1);

function requireUniqueStrings(items: readonly string[], context: z.RefinementCtx): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [index],
        message: 'items must be unique',
      });
      return;
    }
    seen.add(item);
  });
}

const SubagentBaseArgsSchema = z
  .object({
    description: NonEmptyStringSchema,
    prompt: NonEmptyStringSchema,
    /** 具体 enum 由启用插件的 subagent registry 在 Tool JSON Schema 中动态收窄。 */
    subagent_type: NonEmptyStringSchema.optional(),
    /** 用户创建的 Agent 名称；取值由运行开始时冻结的名单决定，与 subagent_type 二选一。 */
    agent_name: NonEmptyStringSchema.optional(),
  })
  .strict();

function requireSingleTarget(
  args: { readonly subagent_type?: string; readonly agent_name?: string },
  context: z.RefinementCtx
): void {
  if (args.subagent_type !== undefined && args.agent_name !== undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['agent_name'],
      message: 'agent_name 与 subagent_type 只能提供一个',
    });
  }
}

export const SubagentArgsSchema = SubagentBaseArgsSchema.superRefine(requireSingleTarget);

/** 仅供 Renderer 回放旧调用；live 工具参数不接受退役材料字段。 */
export const SubagentPresentationArgsSchema = SubagentBaseArgsSchema.extend({
  input_documents: z
    .array(WorkspaceFileLocatorSchema)
    .min(1)
    .superRefine(requireUniqueStrings)
    .optional(),
}).superRefine(requireSingleTarget);

export const SubagentStatusSchema = z.enum(['completed', 'partial', 'failed', 'cancelled']);

export const SubagentWorkspaceArtifactRefSchema = z
  .string()
  .trim()
  .regex(
    /^workspace:[A-Za-z0-9][A-Za-z0-9._-]*$/,
    'Subagent Workspace artifact must use workspace:<inode>'
  );

export const SubagentToolOutputArtifactRefSchema = z
  .string()
  .trim()
  .superRefine((value, context) => {
    const prefix = 'tool_output://blobs/';
    if (!value.startsWith(prefix)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Subagent ToolOutput artifact must use tool_output://blobs/<blob_id>',
      });
      return;
    }
    const parsedBlobId = ToolOutputBlobIdSchema.safeParse(value.slice(prefix.length));
    if (!parsedBlobId.success) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Subagent ToolOutput artifact contains an invalid blob_id',
      });
    }
  });

/**
 * 子 Agent 可交还给父 Agent 的正式产物身份。
 *
 * 除 Workspace inode 与 ToolOutput blob 外，还接纳 generate_image 写入对话工作目录后
 * 返回的图片 locator，父 Agent 可用 read_file(locator=...) 查看。
 * SharedMemory、Evidence 和任意 Resource URI 都不是协作产物；它们不能通过扩大
 * 这个联合重新混入 live 工具结果。
 */
export const SubagentArtifactRefSchema = z.union([
  SubagentWorkspaceArtifactRefSchema,
  SubagentToolOutputArtifactRefSchema,
  ConversationFileLocatorSchema,
]);

const UniqueSubagentArtifactRefsSchema = z
  .array(SubagentArtifactRefSchema)
  .superRefine(requireUniqueStrings);
const SingleSubrunIdSchema = z
  .array(NonEmptyStringSchema)
  .length(1)
  .superRefine(requireUniqueStrings);

export const SubagentResultSchema = z
  .object({
    data: z
      .object({
        description: NonEmptyStringSchema,
        subagent_type: NonEmptyStringSchema,
        /** 用户创建的 Agent 被找来帮忙时的稳定身份与名称；普通子 Agent 不写。 */
        agent: z
          .object({
            id: NonEmptyStringSchema,
            name: NonEmptyStringSchema,
          })
          .strict()
          .optional(),
        /** child run 启动时锁定的 Host 模型身份，供父 Agent 与只读详情展示同一执行事实。 */
        model_id: NonEmptyStringSchema,
        /** 单次 subagent 当前只创建一个 child；数组形状与 Conversation 权威顺序协议一致。 */
        subrun_ids: SingleSubrunIdSchema,
        status: SubagentStatusSchema,
        final_answer: z.string(),
        artifacts: UniqueSubagentArtifactRefsSchema,
        last_progress: NonEmptyStringSchema.optional(),
        error: NonEmptyStringSchema.optional(),
      })
      .strict(),
    observation: NonEmptyStringSchema,
  })
  .strict();

export type SubagentArgs = z.infer<typeof SubagentArgsSchema>;
export type SubagentStatus = z.infer<typeof SubagentStatusSchema>;
export type SubagentArtifactRef = z.infer<typeof SubagentArtifactRefSchema>;
export type SubagentResult = z.infer<typeof SubagentResultSchema>;

export function parseSubagentResult(value: unknown): SubagentResult {
  return SubagentResultSchema.parse(value);
}
