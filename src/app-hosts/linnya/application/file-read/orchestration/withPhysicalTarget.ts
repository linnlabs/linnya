import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ParsedFileLocator } from '@app/schemas';
import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import { PhysicalFileReadError, type PhysicalFileReadScope } from '../definitions/physicalFileRead';

function hostAbsolutePath(parsed: Extract<ParsedFileLocator, { kind: 'file' }>): string {
  const absolutePath = fileURLToPath(parsed.url);
  if (absolutePath.includes('\0')) {
    throw new PhysicalFileReadError('READ_FILE_LOCATOR_INVALID', 'file locator 解码后包含 NUL。');
  }
  return absolutePath;
}

/** 链接操作和材料复核都须在原对话目录准入期间完成，不能把路径带出回调再读取。 */
export async function withPhysicalTarget<T>(input: {
  readonly parsed: Extract<ParsedFileLocator, { kind: 'conversation' | 'file' }>;
  readonly conversationId: string;
  readonly admission: ConversationWorkDirectoryAdmissionPort;
  readonly use: (target: {
    readonly absolutePath: string;
    readonly scope: PhysicalFileReadScope;
  }) => Promise<T>;
}): Promise<T> {
  if (input.parsed.kind === 'file') {
    return input.use({
      absolutePath: hostAbsolutePath(input.parsed),
      scope: { kind: 'host' },
    });
  }
  const conversationParsed = input.parsed;
  return input.admission.withAdmission(
    { conversationId: input.conversationId },
    directory => input.use({
      absolutePath: path.resolve(directory.absolutePath, ...conversationParsed.relativePath.split('/')),
      scope: { kind: 'conversation', rootPath: directory.absolutePath },
    }),
  );
}
