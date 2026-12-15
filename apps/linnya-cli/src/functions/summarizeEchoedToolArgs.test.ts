import { describe, expect, it } from 'vitest';
import type { JsonRecord } from '@app/schemas';
import { summarizeEchoedToolArgs } from './summarizeEchoedToolArgs';

describe('summarizeEchoedToolArgs', () => {
  it('把 input_files[].text 换成 UTF-8 字节数，保留其余参数且不改动原对象', () => {
    const chineseBody = '[{"op":"add","text":"中文卡片"}]';
    const original: JsonRecord = {
      plugin_id: 'canvas',
      argv: ['apply', 'workspace:/board.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
      input_files: [
        { name: 'batch.json', text: chineseBody },
        { name: 'empty.txt', text: '' },
      ],
    };

    const summarized = summarizeEchoedToolArgs(original);

    expect(summarized).toEqual({
      plugin_id: 'canvas',
      argv: ['apply', 'workspace:/board.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
      input_files: [
        { name: 'batch.json', bytes: Buffer.byteLength(chineseBody, 'utf8') },
        { name: 'empty.txt', bytes: 0 },
      ],
    });
    // 确认是多字节 UTF-8 字节数而不是字符数。
    expect(Buffer.byteLength(chineseBody, 'utf8')).toBeGreaterThan(chineseBody.length);
    // 不能就地修改持久投影返回的对象。
    expect(original.input_files).toEqual([
      { name: 'batch.json', text: chineseBody },
      { name: 'empty.txt', text: '' },
    ]);
  });

  it('没有 input_files 或形状不合规时原样返回，保留错误证据', () => {
    const plain: JsonRecord = { locator: 'workspace:/notes.md', content: 'hello' };
    expect(summarizeEchoedToolArgs(plain)).toBe(plain);

    const malformedCases: JsonRecord[] = [
      { plugin_id: 'canvas', argv: [], input_files: 'not-an-array' },
      { plugin_id: 'canvas', argv: [], input_files: [{ name: 'a.json', text: 123 }] },
      { plugin_id: 'canvas', argv: [], input_files: [{ name: 'a.json', text: 'x', extra: true }] },
      { plugin_id: 'canvas', argv: [], input_files: [{ name: 'a.json' }] },
    ];
    for (const malformed of malformedCases) {
      expect(summarizeEchoedToolArgs(malformed)).toBe(malformed);
    }
  });
});
