import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@linnya/foundation';

/**
 * 随当前 App Server profile 保存的一份小设置。
 * 先写完临时文件再替换，落盘成功后才更新运行中的值，所以进程中断不会留下半份 JSON，内存也不会领先于磁盘。
 * 文件损坏时直接报错：静默换回默认值会让用户以为设置还在。
 */
export function createProfileSettingsFile<Settings extends object>(input: {
  readonly file: string;
  readonly schema: { parse(value: unknown): Settings };
  readonly defaults: Settings;
}) {
  let current = input.defaults;
  try {
    current = input.schema.parse(JSON.parse(readFileSync(input.file, 'utf8')));
  } catch (error) {
    if (!isRecord(error) || error.code !== 'ENOENT') throw error;
  }

  return {
    read: (): Settings => ({ ...current }),
    write(changes: Partial<Settings>): Settings {
      const next = input.schema.parse({ ...current, ...changes });
      if (isDeepStrictEqual(next, current)) return { ...current };
      mkdirSync(dirname(input.file), { recursive: true });
      const temporary = `${input.file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
        renameSync(temporary, input.file);
      } finally {
        rmSync(temporary, { force: true });
      }
      current = next;
      return { ...current };
    },
  };
}
