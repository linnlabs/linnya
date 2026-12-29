import { parseArgs } from 'node:util';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import { formatSharedCommandHelp } from '@app/schemas/linnya-command-usage';
import { InboxListRequestSchema, InboxRuleSpecSchema, type InboxRuleSpec } from '@app/schemas/inbox';
import { InboxRequestError, type ProjectInbox } from '../../inbox';

const read = {
  internalDataAccess: 'required', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
} as const;

const fail = (message: string) => ({ exitCode: 2, stderr: message + '\n', stdout: '' });

export function prepareInboxCli(
  inbox: ProjectInbox | undefined, argv: readonly string[], environment: LinnyaCommandEnvironment, max: number,
): ReturnType<BackendPluginCliContribution['prepare']> {
  const [action, ...args] = argv;
  const usage = formatSharedCommandHelp('inbox', environment);
  if (action === '--help') return { status: 'completed', result: { exitCode: 0, stdout: usage + '\n', stderr: '' } };
  const invalid = { status: 'completed', result: fail(usage) } as const;
  const itemId = args[0];
  let proposal: InboxRuleSpec | undefined;
  let query;
  if (action === 'list') {
    try {
      const { positionals, values } = parseArgs({
        args, allowPositionals: true, options: { cursor: { type: 'string' }, limit: { type: 'string' } },
      });
      if (positionals.length > 1) return invalid;
      query = InboxListRequestSchema.omit({ project_id: true }).parse({
        status: positionals[0], cursor: values.cursor, limit: Number(values.limit ?? 10),
      });
    } catch {
      return invalid;
    }
  } else if (action === 'registrations') {
    if (args.length > 2) return invalid;
  } else if (action === 'propose') {
    if (args.length !== 1) return invalid;
    try {
      proposal = InboxRuleSpecSchema.parse(JSON.parse(args[0]));
    } catch {
      return invalid;
    }
  } else if (action === 'pause') {
    if (args.length !== 2 || !itemId || !Number.isSafeInteger(Number(args[1])) || Number(args[1]) < 1) return invalid;
  } else if (action === 'mute' || action === 'unmute') {
    if (args.length) return invalid;
  } else if (!['show', 'read', 'handle', 'reopen'].includes(action) || args.length !== 1 || !itemId) return invalid;
  const list = query;

  return { status: 'ready', plan: {
    access: action === 'list' || action === 'show' || action === 'registrations' ? read : { ...read, internalDataAccess: 'write' },
    async execute({ projectId, signal }) {
      signal.throwIfAborted();
      if (!projectId || !inbox) return fail('Select an available project with an inbox.');
      const output = (data: unknown) => {
        const text = JSON.stringify(data);
        return text.length > max ? fail('Use a smaller --limit or show a single item.') :
          { exitCode: 0, stdout: text + '\n', stderr: '' };
      };
      try {
        const project = { project_id: projectId };
        // 命令只能提议或收窄授权，桌面用户在真实样本预览后才能启用。
        if (action === 'registrations' || action === 'pause' || proposal) {
          const result = inbox.automation(proposal ? { ...project, action: 'propose', spec: proposal }
            : action === 'pause' ? { ...project, action, subscription_id: itemId, version: Number(args[1]) }
              : { ...project, action: 'list', item_id: itemId === '-' ? undefined : itemId, cursor: args[1] });
          return result.kind === 'error' ? fail(result.code) : output(result);
        }
        if (list) {
          const page = inbox.list({ ...project, ...list });
          // 扫描列表不把所有外部正文塞进模型上下文。按编号单独读取。
          return output({ ...page, items: page.items.map(({ id, source, account, title, direction, received_at, read_at, handled_at, delivery }) =>
            ({ id, source, account, title, direction, received_at, read_at, handled_at, delivery })) });
        }
        if (action === 'mute' || action === 'unmute') return output(inbox.configure({ ...project, muted: action === 'mute' }));
        const target = { ...project, item_id: itemId };
        if (action === 'show') {
          const item = inbox.list(target).items[0];
          return item ? output(item) : fail('item_unavailable');
        }
        if (action === 'read' || action === 'handle' || action === 'reopen') {
          const { id, read_at, handled_at } = inbox.update({ ...target, action });
          return output({ id, read_at, handled_at });
        }
        return fail(usage);
      } catch (error) {
        if (error instanceof InboxRequestError) return fail(error.code);
        throw error;
      }
    },
  } };
}
