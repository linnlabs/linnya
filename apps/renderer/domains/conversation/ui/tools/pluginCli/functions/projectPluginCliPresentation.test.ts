import { describe, expect, it } from 'vitest';
import type { CoreCliToolStructuredResult, PluginCliToolStructuredResult } from '@app/schemas';
import {
  projectCoreCliCompactStep,
  projectCoreCliPresentation,
  projectPluginCliCompactStep,
  projectPluginCliPresentation,
} from './projectPluginCliPresentation';

const argv = ['export', '--presentation', 'deck-1', '--note', '季度 复盘'];
const result: PluginCliToolStructuredResult = {
  data: {
    plugin_id: 'slides',
    argv,
    exit_code: 0,
    stdout: '{"kind":"linnya.slides.export-report","file":{"locator":"conversation:/slides-exports/季度 复盘-v3.pptx"}}\n',
    stderr: 'font fallback: Inter\n',
  },
  observation: 'exported',
};

describe('projectPluginCliPresentation：外部命令行运行插件命令的工具卡', () => {
  it('完成后标题写插件命令与子命令，内容给出完整命令行、缩进后的报告和 stderr', () => {
    const projection = projectPluginCliPresentation({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      args: { plugin_id: 'slides', argv },
      result,
      status: 'success',
      phase: 'complete',
    });

    expect(projection.title).toEqual({
      text: { key: 'conversation.tool.pluginCli.completed', fallback: '已运行 {command}', params: { command: 'linnya-slides export' } },
    });
    expect(projection.data).toEqual({
      kind: 'completed',
      commandLine: 'linnya-slides export --presentation deck-1 --note "季度 复盘"',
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
  });

  it('说明文字原样显示；运行中参数读不出时不编造命令', () => {
    const help = projectPluginCliPresentation({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      args: { plugin_id: 'slides', argv: ['--help'] },
      result: { ...result, data: { ...result.data, argv: ['--help'], stdout: 'Linnya Slides CLI\n\nUsage:\n', stderr: '' } },
      status: 'success',
      phase: 'complete',
    });
    expect(help.data).toMatchObject({ commandLine: 'linnya-slides --help', output: 'Linnya Slides CLI\n\nUsage:' });
    expect(help.title?.text.params).toEqual({ command: 'linnya-slides' });

    const streaming = projectPluginCliPresentation({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      args: { plugin_id: 'slides' },
      result: undefined,
      status: 'loading',
      phase: 'start',
    });
    expect(streaming).toEqual({
      data: { kind: 'lifecycle' },
      title: { text: { key: 'conversation.tool.pluginCli.runningUnknown', fallback: '正在运行插件命令' } },
    });
    expect(projectPluginCliCompactStep({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      toolCallId: 'call-1',
      args: { plugin_id: 'slides', argv: ['render', '--slide', '2'] },
      result: undefined,
      status: 'error',
      phase: 'error',
    }).title.params).toEqual({ command: 'linnya-slides render' });
  });

  it('失败时标题写出是哪条命令，内容区在错误原因后显示完整命令行；参数读不出时保持通用失败标题并收起内容区', () => {
    const failed = projectPluginCliPresentation({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      args: { plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] },
      result: undefined,
      status: 'error',
      phase: 'error',
    });
    expect(failed.title).toEqual({
      text: {
        key: 'conversation.tool.pluginCli.failed',
        fallback: '{command} · 执行失败',
        params: { command: 'linnya-slides export' },
      },
    });
    // 失败卡在错误原因之后显示完整命令行，内容区不收起。
    expect(failed.hideContent).toBeUndefined();
    expect(failed.data).toMatchObject({ kind: 'lifecycle', commandLine: expect.stringContaining('linnya-slides export') });

    expect(projectCoreCliPresentation({
      sourceToolName: 'core_cli',
      uiKey: 'core_cli',
      args: { argv: ['history', 'workspace:/notes.md', '--limit', '5'] },
      result: undefined,
      status: 'error',
      phase: 'error',
    }).title?.text.params).toEqual({ command: 'linnya history workspace:/notes.md' });

    const unreadable = projectPluginCliPresentation({
      sourceToolName: 'plugin_cli',
      uiKey: 'plugin_cli',
      args: {},
      result: undefined,
      status: 'error',
      phase: 'error',
    });
    expect(unreadable.title).toEqual({
      text: { key: 'conversation.tool.error.title', fallback: '{toolName} · 执行失败', params: { toolName: 'plugin_cli' } },
    });
    expect(unreadable.hideContent).toBe(true);
  });

  it('core_cli 工具卡显示 linnya 子命令、命令行与输出', () => {
    const coreResult: CoreCliToolStructuredResult = {
      data: {
        argv: ['diff', 'workspace:/notes.md', '--out'],
        exit_code: 0,
        stdout: '{"documentPath":"workspace:/notes.md","output":{"mode":"file","filePath":"conversation:/document-diffs/notes.diff"}}\n',
        stderr: '',
      },
      observation: 'diff ready',
    };
    const projection = projectCoreCliPresentation({
      sourceToolName: 'core_cli',
      uiKey: 'core_cli',
      args: { argv: ['diff', 'workspace:/notes.md', '--out'] },
      result: coreResult,
      status: 'success',
      phase: 'complete',
    });
    expect(projection.title).toEqual({
      text: { key: 'conversation.tool.pluginCli.completed', fallback: '已运行 {command}', params: { command: 'linnya diff workspace:/notes.md' } },
    });
    expect(projection.data).toMatchObject({
      kind: 'completed',
      commandLine: 'linnya diff workspace:/notes.md --out',
    });
    expect(projectCoreCliCompactStep({
      sourceToolName: 'core_cli',
      uiKey: 'core_cli',
      toolCallId: 'call-2',
      args: { argv: ['history', 'workspace:/notes.md'] },
      result: undefined,
      status: 'loading',
      phase: 'start',
    }).title.params).toEqual({ command: 'linnya history workspace:/notes.md' });
  });
});
