import fs from 'node:fs';
import type { z } from 'zod';
import { JsonValueSchema } from '@app/schemas';
import { CredentialStorageError, type CredentialStoragePort } from '../../../shared/credential-storage';

interface WebConfigDefinition<Settings, Config> {
  readonly namespace: 'web-read' | 'web-search';
  readonly defaults: Settings;
  readonly schema: z.ZodType<Settings>;
  previousPreferences(document: unknown): Settings;
  normalize(settings: Settings): Settings;
  project(settings: Settings): Config;
  resolve(input: unknown, current: Settings): Settings;
}

function readPreviousPreferences<T>(
  filePath: string,
  defaults: T,
  parse: (document: unknown) => T,
): T {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return defaults;
    throw new CredentialStorageError('unreadable');
  }
  try {
    return parse(JSON.parse(raw));
  } catch {
    // 解析错误可能包含旧凭据片段，禁止把原始异常传给 IPC。
    throw new CredentialStorageError('invalid_format');
  }
}

export function createFileWebConfigStore<Settings, Config>(definition: WebConfigDefinition<Settings, Config>) {
  const { namespace, defaults, schema, previousPreferences, normalize, project, resolve } = definition;
  return {
    async open(filePath: string, storage: CredentialStoragePort) {
      const initial = storage.read(namespace).has('settings')
        ? defaults
        : readPreviousPreferences(filePath, defaults, previousPreferences);
      let queue = Promise.resolve();

      function readSettings(): Settings {
        const stored = storage.read(namespace).get('settings');
        if (stored === undefined) return initial;
        const parsed = schema.safeParse(stored);
        if (!parsed.success) throw new CredentialStorageError('invalid_format');
        return normalize(parsed.data);
      }

      // 打开时即拒绝损坏的凭据。后续每次读取仍以当前文件为准。
      readSettings();
      return {
        readSettings,
        read: () => project(readSettings()),
        preview: (input: unknown) => project(resolve(input, readSettings())),
        save(input: unknown): Promise<Settings> {
          // 排到本次保存才合并槽位，选择与对应 Key 一次提交。失败只影响本次调用。
          const operation = queue.then(async () => {
            const settings = resolve(input, readSettings());
            await storage.update(namespace, new Map([['settings', JsonValueSchema.parse(settings)]]));
            return settings;
          });
          queue = operation.then(() => undefined, () => undefined);
          return operation;
        },
      };
    },
  };
}
