import { describe, expect, it } from 'vitest';
import type { ToolPresentationProjectorInput } from '../../types';
import { projectLinnyaCommandCompactStep, projectLinnyaCommandPresentation } from './projectLinnyaCommandPresentation';

const argv = ['slides', 'export', '--presentation', 'deck-1', '--note', '季度 复盘'];
const stdout = '{"kind":"linnya.slides.export-report","file":{"locator":"conversation:/slides-exports/季度 复盘-v3.pptx"}}\n';

const command = (input: Partial<ToolPresentationProjectorInput>): ToolPresentationProjectorInput => ({
  sourceToolName: 'linnya_command', uiKey: 'linnya_command', args: { argv }, result: undefined, status: 'loading', phase: 'start', ...input,
});
const succeeded = (data: object, sourceToolName = 'linnya_command') => projectLinnyaCommandPresentation(command({
  sourceToolName, uiKey: sourceToolName, args: {}, status: 'success', phase: 'complete',
  result: { data: { exit_code: 0, stdout: '', stderr: '', ...data }, observation: '' },
}));

describe('外部终端运行的 linnya 命令的工具卡', () => {
  it('完成后标题写命令短名，内容给出完整命令行、缩进后的报告和 stderr', () => {
    const projection = succeeded({ argv, stdout, stderr: 'font fallback: Inter\n' });
    expect(projection.title).toEqual({
      text: { key: 'conversation.tool.linnyaCommand.completed', fallback: '已运行 {command}', params: { command: 'linnya slides export' } },
    });
    expect(projection.data).toEqual({
      kind: 'completed',
      commandLine: 'linnya slides export --presentation deck-1 --note "季度 复盘"',
      output: [
        '{',
        '  "kind": "linnya.slides.export-report",',
        '  "file": {',
        '    "locator": "conversation:/slides-exports/季度 复盘-v3.pptx"',
        '  }',
        '}',
        '',
        'font fallback: Inter',
      ].join('\n'),
    });
    // 不是 JSON 的输出原样显示。
    expect(succeeded({ argv: ['diff', 'workspace:/a.md'], stdout: '-旧\n+新\n' }).data).toMatchObject({ output: '-旧\n+新' });
  });

  it('运行中显示命令；参数还读不出时不编造命令', () => {
    expect(projectLinnyaCommandPresentation(command({}))).toMatchObject({
      title: { text: { fallback: '正在运行 {command}', params: { command: 'linnya slides export' } } },
    });
    expect(projectLinnyaCommandPresentation(command({ args: {} }))).toEqual({
      data: { kind: 'lifecycle' },
      title: { text: { key: 'conversation.tool.linnyaCommand.runningUnknown', fallback: '正在运行 linnya 命令' } },
    });
    expect(projectLinnyaCommandCompactStep({
      sourceToolName: 'linnya_command', uiKey: 'linnya_command', toolCallId: 'call-1',
      args: { argv: ['history', 'workspace:/notes.md'] }, result: undefined, status: 'loading', phase: 'start',
    }).title.params).toEqual({ command: 'linnya history workspace:/notes.md' });
  });

  it('失败时标题写出是哪条命令，错误原因后显示完整命令行；参数读不出时保持通用失败标题并收起内容区', () => {
    const failed = projectLinnyaCommandPresentation(command({ status: 'error', phase: 'error' }));
    expect(failed.title).toEqual({
      text: { key: 'conversation.tool.linnyaCommand.failed', fallback: '{command} · 执行失败', params: { command: 'linnya slides export' } },
    });
    expect(failed.hideContent).toBeUndefined();
    expect(failed.data).toMatchObject({ kind: 'lifecycle', commandLine: expect.stringContaining('--presentation deck-1') });

    const unreadable = projectLinnyaCommandPresentation(command({ args: {}, status: 'error', phase: 'error' }));
    expect(unreadable.title?.text).toMatchObject({ fallback: '{toolName} · 执行失败', params: { toolName: 'linnya_command' } });
    expect(unreadable.hideContent).toBe(true);
  });

  it('旧记录（plugin_cli、core_cli）按现在的写法显示', () => {
    expect(succeeded({ plugin_id: 'slides', argv: argv.slice(1), stdout }, 'plugin_cli')).toMatchObject({
      title: { text: { params: { command: 'linnya slides export' } } },
      data: { commandLine: 'linnya slides export --presentation deck-1 --note "季度 复盘"' },
    });
    expect(succeeded({ argv: ['diff', 'workspace:/a.md', '--out'] }, 'core_cli').data).toMatchObject({ commandLine: 'linnya diff workspace:/a.md --out' });
    expect(projectLinnyaCommandPresentation(command({
      sourceToolName: 'plugin_cli', uiKey: 'plugin_cli', args: { plugin_id: 'slides', argv: ['render', 'deck.js'] }, status: 'error', phase: 'error',
    })).title?.text.params).toEqual({ command: 'linnya slides render deck.js' });
  });
});
