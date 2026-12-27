import { randomBytes } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ensureConversationSubdirectory } from '../../../adapters/conversation-subdirectory';
import { LINNYA_COMMAND_INPUT_DIRECTORY, type LinnyaCommandInputFile } from '../definitions/linnyaCommandRuntime';

/**
 * 把终端送来的输入文件写进会话目录的 inputs/。
 *
 * 同名文件整份替换：先写同目录下的临时文件再改名，改名替换的是目录项本身，
 * 预先放好的同名符号链接不会把内容带到会话目录外；命令读到的要么是旧文件、要么是完整的新文件。
 * 会话目录里的 Shell 能放链接（同一对话里 Linnya Agent 的 Shell），所以 inputs/ 本身也要核对（ensureConversationSubdirectory）。
 */
export async function writeLinnyaCommandInputFiles(input: {
  readonly root: string;
  readonly files: readonly LinnyaCommandInputFile[];
  readonly signal?: AbortSignal;
}): Promise<void> {
  const directory = await ensureConversationSubdirectory(input.root, LINNYA_COMMAND_INPUT_DIRECTORY);
  for (const file of input.files) {
    input.signal?.throwIfAborted();
    const target = path.join(directory, file.name);
    const temporary = `${target}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, file.text, { encoding: 'utf8', flag: 'wx', mode: 0o600, ...(input.signal ? { signal: input.signal } : {}) });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
