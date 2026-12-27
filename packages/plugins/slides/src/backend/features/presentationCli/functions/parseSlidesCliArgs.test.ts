import { describe, expect, it } from 'vitest';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import { SlidesCliError, SlidesCliExitCode } from '../definitions/slidesCli';
import { parseSlidesCliArgs } from './parseSlidesCliArgs';

describe('parseSlidesCliArgs', () => {
  it('把 render 参数转换成稳定截图请求', () => {
    const invocation = parseSlidesCliArgs([
      'render',
      '--database', '/tmp/workspace.sqlite',
      '--presentation', 'deck-1',
      '--output', '/tmp/slides-output',
      '--from', '2',
      '--to', '4',
      '--width', '1200',
      '--pixel-ratio', '2',
      '--overwrite',
    ]);

    expect(invocation).toEqual({
      kind: 'command',
      command: {
        kind: 'render',
        databasePath: '/tmp/workspace.sqlite',
        presentationId: 'deck-1',
        request: {
          selection: {
            kind: 'range',
            fromSlideNumber: 2,
            toSlideNumber: 4,
          },
          profile: {
            id: 'slides-cli-agent-review-v1',
            viewportWidthPx: 1200,
            pixelRatio: 2,
          },
          encoding: { kind: 'agent_review_jpeg' },
          output: {
            kind: 'directory',
            root: '/tmp/slides-output',
            overwrite: true,
          },
        },
      },
    });
  });

  it('inspect 支持页选择、截断、源码聚焦和显式启发式', () => {
    const invocation = parseSlidesCliArgs([
      'inspect',
      '--presentation', 'deck-1',
      '--slide', '3',
      '--max-slides', '5',
      '--heuristics',
      '--source-range', '20:24',
      '--source-range', '80:91',
    ]);

    expect(invocation).toEqual({
      kind: 'command',
      command: {
        kind: 'inspect',
        presentationId: 'deck-1',
        request: {
          selection: { kind: 'single', slideNumber: 3 },
          maxSlides: 5,
          includeHeuristics: true,
          focus: [
            { startLine: 20, endLine: 24 },
            { startLine: 80, endLine: 91 },
          ],
        },
      },
    });
  });

  it('拒绝无效或超过四个的源码范围', () => {
    expect(() => parseSlidesCliArgs([
      'inspect', '--presentation', 'deck-1', '--source-range', '20-24',
    ])).toThrow('--source-range must use start:end');
    expect(() => parseSlidesCliArgs([
      'inspect', '--presentation', 'deck-1', '--source-range', '24:20',
    ])).toThrow('--source-range end cannot be smaller');
    expect(() => parseSlidesCliArgs([
      'inspect', '--presentation', 'deck-1',
      ...Array.from({ length: 5 }, () => ['--source-range', '1:1']).flat(),
    ])).toThrow('--source-range may be repeated at most 4 times');
  });

  it('不再暴露独立 diagnose 子命令', () => {
    expect(() => parseSlidesCliArgs([
      'diagnose',
      '--presentation', 'deck-1',
    ])).toThrow('There is no command diagnose.');
  });

  it('拒绝互相冲突的页选择参数并返回稳定 usage exit code', () => {
    expect(() => parseSlidesCliArgs([
      'inspect',
      '--presentation', 'deck-1',
      '--slide', '1',
      '--from', '1',
      '--to', '2',
    ])).toThrowError(expect.objectContaining<Partial<SlidesCliError>>({
      code: 'slides.cli.invalid_arguments',
      exitCode: SlidesCliExitCode.INVALID_ARGUMENTS,
    }));
  });

  it('在启动截图 runtime 前拒绝超出统一像素预算的 render profile', () => {
    expect(() => parseSlidesCliArgs([
      'render',
      '--presentation', 'deck-1',
      '--output', '/tmp/slides-output',
      '--width', '4096',
      '--pixel-ratio', '4',
    ])).toThrowError(expect.objectContaining<Partial<SlidesCliError>>({
      code: 'slides.cli.invalid_arguments',
      exitCode: SlidesCliExitCode.INVALID_ARGUMENTS,
    }));
  });

  it('帮助先给命令一览，单条命令的 --help 只讲这一条；App 与独立程序各讲自己支持的写法', () => {
    const managed = () => ({
      root: '/conversation/slides',
      directoryReference: formatConversationFileLocator('slides'),
    });
    const help = (argv: readonly string[], app: boolean) => {
      const invocation = parseSlidesCliArgs(argv, app ? { render: managed, export: managed } : undefined);
      if (invocation.kind !== 'help') throw new Error('Expected help invocation');
      return invocation.text;
    };
    for (const name of ['inspect', 'render', 'export', 'fonts list', 'fonts check']) {
      expect(help(['--help'], true)).toContain(`\nlinnya slides ${name} --`);
    }
    // 问用法不要求先写对参数，写在哪一级后面都算。
    const render = help(['render', '--help'], true);
    expect(render).toContain('do not hide it behind a pipe');
    expect(render).not.toContain('fonts');
    expect(help(['help', 'render'], true)).toBe(render);
    expect(help(['fonts', 'list', '-h'], true)).toContain('--target office (default)');

    expect(help(['--help'], true)).not.toMatch(/--database|--output/u);
    expect(render).not.toMatch(/--database|--output|Xvfb/u);
    expect(help(['render', '--help'], false)).toMatch(/^slides render .*--output DIRECTORY[^]*Xvfb/u);
    expect(help([], false)).not.toContain('\nslides export');
  });

  it('受管调用自动选择对话根目录下的输出，并拒绝调用方覆盖输出目录', () => {
    const output = () => ({
      root: '/conversation/slides-renders/presentation-deck',
      directoryReference: formatConversationFileLocator('slides-renders/presentation-deck'),
    });
    const managed = { render: output, export: output };
    const invocation = parseSlidesCliArgs(['render', '--presentation', 'deck-1'], managed);
    expect(invocation).toMatchObject({
      kind: 'command',
      command: {
        kind: 'render',
        outputDirectoryReference: 'conversation:/slides-renders/presentation-deck',
        request: {
          encoding: { kind: 'agent_review_jpeg' },
          output: {
            kind: 'latest_version',
            root: '/conversation/slides-renders/presentation-deck',
          },
        },
      },
    });
    expect(() => parseSlidesCliArgs(['render', '--presentation', 'deck-1', '--output', '/tmp/out'], managed)).toThrow('Linnya chooses the output directory; --output and --overwrite work only in the standalone Slides CLI');
  });

  it('fonts check 不要求 presentation，并保留精确 family 查询', () => {
    expect(parseSlidesCliArgs([
      'fonts', 'check', '--family', ' PingFang SC ',
    ])).toEqual({
      kind: 'command',
      command: {
        kind: 'fonts-check',
        family: 'PingFang SC',
      },
    });
  });

  it('fonts list 默认列 Office 通用字体，本机目录才分页', () => {
    expect(parseSlidesCliArgs([
      'fonts', 'list', '--script', 'eastAsian',
    ])).toEqual({
      kind: 'command',
      command: { kind: 'fonts-list', target: 'office', script: 'eastAsian' },
    });
    expect(parseSlidesCliArgs([
      'fonts', 'list', '--script', 'eastAsian', '--target', 'local', '--limit', '20', '--offset', '40',
    ])).toEqual({
      kind: 'command',
      command: {
        kind: 'fonts-list',
        target: 'local',
        request: { script: 'eastAsian', limit: 20, offset: 40 },
      },
    });
  });

  it('fonts list 拒绝未知脚本、无界 limit 和 presentation 参数', () => {
    expect(() => parseSlidesCliArgs([
      'fonts', 'list', '--script', 'chinese',
    ])).toThrow('--script must be one of');
    expect(() => parseSlidesCliArgs([
      'fonts', 'list', '--script', 'latin', '--target', 'local', '--limit', '101',
    ])).toThrow('--limit must not exceed 100');
    expect(() => parseSlidesCliArgs([
      'fonts', 'list', '--script', 'latin', '--limit', '10',
    ])).toThrow('--limit and --offset require --target local');
    expect(() => parseSlidesCliArgs([
      'fonts', 'list', '--script', 'latin', '--target', 'windows',
    ])).toThrow('--target must be one of');
    expect(() => parseSlidesCliArgs([
      'fonts', 'check', '--family', 'Georgia', '--target', 'office',
    ])).toThrow('--target');
    expect(() => parseSlidesCliArgs([
      'fonts', 'check', '--family', 'Georgia', '--presentation', 'deck-1',
    ])).toThrow('Presentation options are not available');
  });

  it('独立 CLI 没有受管导出目录，export 不可用', () => {
    expect(() => parseSlidesCliArgs(['export', '--presentation', 'deck-1']))
      .toThrow(/standalone Slides CLI only reads.*linnya slides export/u);
  });

  it('选项写错时报出具体哪个选项，外部 Agent 能据此自行改正', () => {
    expect(() => parseSlidesCliArgs(['render', '--presentation', 'deck-1', '--slides', '2']))
      .toThrowError(expect.objectContaining<Partial<SlidesCliError>>({
        code: 'slides.cli.invalid_arguments',
        message: expect.stringMatching(/^Invalid command options: Unknown option '--slides'\nUsage: slides render --presentation ID /u),
      }));
    expect(() => parseSlidesCliArgs(['fonts', 'check', '--family']))
      .toThrow(/^Invalid font command options: Option '--family <value>' argument missing/u);
  });

  it('不再暴露私有 history / diff 子命令（已统一到 Core CLI，退出码为 2）', () => {
    for (const subcommand of ['history', 'diff'] as const) {
      expect(() => parseSlidesCliArgs([subcommand, '--presentation', 'deck-1']))
        .toThrowError(expect.objectContaining<Partial<SlidesCliError>>({
          code: 'slides.cli.invalid_arguments',
          exitCode: SlidesCliExitCode.INVALID_ARGUMENTS,
          message: expect.stringContaining(`There is no command ${subcommand}.\nCommands: inspect, render, fonts list, fonts check.`),
        }));
    }
  });
});
