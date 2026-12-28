import { NonEmptyStringSchema, TrimmedStringSchema } from '../scalar-schemas';
import { z } from 'zod';

import {
  COMMAND_RUNTIME_PROTOCOL_VERSION,
  CommandExecutionIdentitySchema,
  hasSameCommandExecutionIdentity,
} from './commandExecution';
import { CommandPermissionSnapshotV1Schema } from './commandPermission';

export const SHELL_COMMAND_MAX_LENGTH = 12_000;
export const SHELL_DESCRIPTION_MAX_LENGTH = 200;

/**
 * 命令说明只用于对话命令卡、审批卡和总览展示，不参与授权、风险、审批匹配、身份或去重。
 * 模型可能传出空串、换行或超长文本；在 schema 边界收敛成缺省值，
 * 避免因为展示字段拒绝本来可以执行的命令。
 */
export const ShellCommandDescriptionSchema = TrimmedStringSchema
  .max(SHELL_DESCRIPTION_MAX_LENGTH)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u, 'shell description must be a single line of visible text')
  .optional()
  .catch(undefined);

export function countShellCommandCharacters(value: string): number {
  return Array.from(value).length;
}

export const ShellCommandTextSchema = NonEmptyStringSchema.refine(
  value => !value.includes('\0'),
  'shell command must not contain NUL',
).refine(
  value => countShellCommandCharacters(value) <= SHELL_COMMAND_MAX_LENGTH,
  `shell command must not exceed ${SHELL_COMMAND_MAX_LENGTH} Unicode characters`,
);

export const ShellWorkingDirectorySchema = NonEmptyStringSchema.refine(
  value => value.trim().length > 0 && !value.includes('\0'),
  'shell cwd must not be blank or contain NUL',
);

/**
 * 风险判断、审批卡、审计和最终执行共同引用这一份提案。
 * renderer 的审批回复不会再次携带这些字段，因此不能在批准时替换命令或 cwd。
 */
export const ShellCommandProposalV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('shell_command_proposal'),
  identity: CommandExecutionIdentitySchema,
  command: ShellCommandTextSchema,
  description: ShellCommandDescriptionSchema,
  cwd: ShellWorkingDirectorySchema,
  permission: CommandPermissionSnapshotV1Schema,
  references_sensitive_path: z.boolean().optional(),
}).strict().superRefine((proposal, context) => {
  if (!hasSameCommandExecutionIdentity(proposal.identity, proposal.permission.identity)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['permission', 'identity'],
      message: 'permission snapshot must belong to the same command execution',
    });
  }
});
export type ShellCommandProposalV1 = z.infer<typeof ShellCommandProposalV1Schema>;

export function parseShellCommandProposal(value: unknown): ShellCommandProposalV1 {
  return ShellCommandProposalV1Schema.parse(value);
}
