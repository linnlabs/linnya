import { PRESENTATION_BUILD_SOURCE_MAX_BYTES } from '../definitions/presentationBuildWorkerProtocol';

/** 写入端和 Worker 协议按同一份 UTF-8 源码计量，中文字符不能按 JS 字符串长度计算。 */
export function describeSourceSizeViolation(source: string): string | undefined {
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes <= PRESENTATION_BUILD_SOURCE_MAX_BYTES) return undefined;
  return `deck.js source exceeds the typecheck limit of ${PRESENTATION_BUILD_SOURCE_MAX_BYTES} bytes `
    + `(${PRESENTATION_BUILD_SOURCE_MAX_BYTES / 1024} KiB). The source is ${bytes} bytes in UTF-8.`;
}
