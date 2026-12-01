import {
  DOCUMENT_DIFF_INLINE_MAX_BYTES,
  type DocumentDiffOutput,
} from '@app/schemas/document-version-diff';

/**
 * 将 unified diff 文本按完整行与 UTF-8 字节上限裁剪为内联输出。
 * 绝不切碎多字节字符或只给半行，也不污染外层 JSON 结构。
 */
export function formatInlineUnifiedDiff(
  unifiedDiff: string,
  maxBytes = DOCUMENT_DIFF_INLINE_MAX_BYTES,
): DocumentDiffOutput {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative integer.');
  }
  const totalBytes = Buffer.byteLength(unifiedDiff, 'utf8');
  if (totalBytes <= maxBytes) {
    return {
      mode: 'inline',
      inlineText: unifiedDiff,
      truncated: false,
      totalBytes,
      displayedBytes: totalBytes,
    };
  }

  const lines = unifiedDiff.split('\n');
  // 末尾换行导致 split 最后一项是空串，组回时保留每行自己的 '\n'。
  const endsWithNewline = unifiedDiff.endsWith('\n');
  if (endsWithNewline) lines.pop();

  const kept: string[] = [];
  let usedBytes = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const hasTrailingNewline = index < lines.length - 1 || endsWithNewline;
    const chunk = `${lines[index]!}${hasTrailingNewline ? '\n' : ''}`;
    const chunkBytes = Buffer.byteLength(chunk, 'utf8');
    if (usedBytes + chunkBytes > maxBytes) break;
    kept.push(chunk);
    usedBytes += chunkBytes;
  }

  return {
    mode: 'inline',
    inlineText: kept.join(''),
    truncated: true,
    totalBytes,
    displayedBytes: usedBytes,
  };
}
