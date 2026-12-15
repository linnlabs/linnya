import { z } from 'zod';
import { readPositionals } from '../arguments/readArguments';
import type { TaskAction } from '../../../backend/features/tasks/actions';
const id = z.string().trim().min(1),
  revision = z.string().regex(/^\d+$/u).transform(Number).pipe(z.int().nonnegative());
export function parseTaskCommand(action: string, args: readonly string[]) {
  switch (action) {
    case 'waiting':
    case 'mine':
      readPositionals(z.tuple([]), args);
      return { kind: 'taskProject', action } as const;
    case 'list':
    case 'next': {
      const [table, , viewId] = readPositionals(
        z.union([z.tuple([id]), z.tuple([id, z.literal('--view'), id])]),
        args
      );
      return { kind: 'taskList', action, table, viewId } as const;
    }
    case 'claim':
    case 'takeover':
    case 'release':
    case 'reclaim':
    case 'cancel':
    case 'approve':
    case 'return':
    case 'submit': {
      const [table, rowId, version, key, note] =
        action === 'submit' || action === 'return' || (action === 'release' && args.length === 5)
          ? readPositionals(z.tuple([id, id, revision, id, id]), args)
          : readPositionals(z.tuple([id, id, revision, id]), args);
      const request: TaskAction = { action, rowId, revision: version, key, note: note ?? '' };
      return { kind: 'taskAction', request, table } as const;
    }
    default:
      throw new Error('未知任务命令，请运行 linnya-base --help。');
  }
}
