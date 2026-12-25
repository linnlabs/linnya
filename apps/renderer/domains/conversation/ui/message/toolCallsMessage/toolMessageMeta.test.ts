import { describe, expect, it } from 'vitest';
import { projectToolErrorMessage, readToolErrorDiagnostic } from './toolMessageMeta';

describe('toolMessageMeta', () => {
  it('读取 canonical tool_output.error', () => {
    const diagnostic = readToolErrorDiagnostic({
      error: 'Structured tool failure',
    });

    expect(diagnostic).toBe('Structured tool failure');
  });

  it('不兼容伪装到 data.error 的旧失败形状', () => {
    expect(readToolErrorDiagnostic({ data: { error: 'Legacy failure' } })).toBeUndefined();
  });

  it('优先展示真实错误，并在 observation 提供额外信息时一并展示', () => {
    expect(projectToolErrorMessage({
      toolResult: { error: 'Provider returned HTTP 429' },
      observation: '请稍后重试。',
      fallback: '未知错误',
    })).toBe('Provider returned HTTP 429\n\n请稍后重试。');
  });

  it('只有错误正文确实缺失时才使用 fallback', () => {
    expect(projectToolErrorMessage({
      toolResult: undefined,
      observation: '  ',
      fallback: '未知错误',
    })).toBe('未知错误');
  });

  it('命令行失败里的 JSON 错误信封显示为“错误码: 说明”，其他行不动', () => {
    const error = 'linnya history exited with code 1:\n'
      + '{"ok":false,"error":{"code":"document_not_found","message":"Document not found in current project: workspace:/不存在.md"}}';
    expect(projectToolErrorMessage({ toolResult: { error }, observation: error, fallback: '未知错误' })).toBe(
      'linnya history exited with code 1:\ndocument_not_found: Document not found in current project: workspace:/不存在.md',
    );
    const show = (text: string) => projectToolErrorMessage({ toolResult: { error: text }, observation: '', fallback: '未知错误' });
    // 画布不写 ok，多维表格不套 error 这一层。
    expect(show('{"error":{"code":"card_not_found","message":"没有 c9 这张卡。"}}')).toBe('card_not_found: 没有 c9 这张卡。');
    expect(show('{"ok":false,"code":"revision_conflict","message":"这一行已有新版本。"}')).toBe('revision_conflict: 这一行已有新版本。');
    // 说明里让人去看的细节不能丢。
    expect(show('{"error":{"code":"invalid_operations","message":"按 issues 修正。","issues":[{"operation":0,"field":"0.x"}]}}'))
      .toBe('invalid_operations: 按 issues 修正。\n{"issues":[{"operation":0,"field":"0.x"}]}');
    expect(show('{"ok":false,"code":"invalid_value","fieldId":"f1","message":"不是数字。"}')).toBe('invalid_value: 不是数字。\n{"fieldId":"f1"}');
    expect(show('{"ok":true}')).toBe('{"ok":true}');
  });
});
