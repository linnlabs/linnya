import { parseArgs } from 'node:util';
import { z } from 'zod';
import { ConversationDelegationSchema } from '@app/schemas/conversation-delegations';

export const DELEGATIONS_USAGE = `linnya delegations start --agent <agent-id> --title <title> --request-id <key> (--prompt <text> | --prompt-file <conversation-path>)
linnya delegations continue <id> --request-id <key> (--prompt <text> | --prompt-file <conversation-path>)
linnya delegations list | show <id> [--request-id <key> | --run-id <id>] | stop <id> [--request-id <key>]
Use a unique request key for each dispatch. Reuse it only for the same request. Before continuing, read the conversation and follow the user's latest instructions.`;

const text = z.string().trim().min(1);
// 请求号会进入唤醒中的可执行查询示例，只接纳不需要额外 Shell 引用的标识符。
const key = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u);
const request = z.strictObject({
  'request-id': key,
  prompt: text.optional(),
  'prompt-file': text.optional(),
});

export function parseDelegationsCommand(argv: string[]) {
  const [kind, ...args] = argv;
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'run-id': { type: 'string' },
      agent: { type: 'string' },
      title: { type: 'string' },
      'request-id': { type: 'string' },
      prompt: { type: 'string' },
      'prompt-file': { type: 'string' },
    },
  });
  if (kind === 'list' && !args.length) return { kind } as const;
  if (positionals.length !== (kind === 'start' ? 0 : 1))
    throw new Error('Invalid delegation arguments.');
  if (kind === 'show' && values['run-id'] !== undefined) {
    const fields = z.strictObject({ 'run-id': text }).parse(values);
    return { kind, id: text.parse(positionals[0]), runId: fields['run-id'] } as const;
  }
  if (kind === 'show' || kind === 'stop') {
    const fields = z.strictObject({ 'request-id': key.optional() }).parse(values);
    return { kind, id: text.parse(positionals[0]), requestId: fields['request-id'] } as const;
  }
  if (kind !== 'start' && kind !== 'continue') throw new Error('Unknown delegation command.');
  if ((values.prompt === undefined) === (values['prompt-file'] === undefined))
    throw new Error('Choose exactly one prompt source.');
  const source =
    values.prompt === undefined
      ? { file: text.parse(values['prompt-file']) }
      : { prompt: text.parse(values.prompt) };
  if (kind === 'start') {
    const fields = request
      .extend({ agent: text, title: ConversationDelegationSchema.shape.title })
      .parse(values);
    return {
      kind,
      agentId: fields.agent,
      title: fields.title,
      requestId: fields['request-id'],
      ...source,
    } as const;
  }
  const fields = request.parse(values);
  return {
    kind,
    id: text.parse(positionals[0]),
    requestId: fields['request-id'],
    ...source,
  } as const;
}
