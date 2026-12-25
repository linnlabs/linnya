import { z } from 'zod';

import {
  PLUGIN_CLI_MAX_ARG_COUNT,
  PLUGIN_CLI_MAX_ARG_LENGTH,
} from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';

const CoreCliToolArgumentsSchema = z.object({
  argv: z.array(
    z.string()
      .max(PLUGIN_CLI_MAX_ARG_LENGTH, `One argument can have at most ${PLUGIN_CLI_MAX_ARG_LENGTH} characters`)
      .refine(value => !value.includes('\0'), 'core CLI arguments must not contain NUL'),
  )
    .min(1, 'argv must contain a subcommand (for example "history" or "diff")')
    .max(PLUGIN_CLI_MAX_ARG_COUNT, `A command can have at most ${PLUGIN_CLI_MAX_ARG_COUNT} arguments`),
}).strict();

export type CoreCliToolArguments = z.infer<typeof CoreCliToolArgumentsSchema>;

export function parseCoreCliToolArguments(
  args: unknown,
): { readonly success: true; readonly value: CoreCliToolArguments } | { readonly success: false; readonly error: string } {
  const parsed = CoreCliToolArgumentsSchema.safeParse(args);
  if (parsed.success) return { success: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.') || 'arguments';
  return { success: false, error: `core_cli ${field}: ${issue?.message ?? 'invalid arguments'}` };
}
