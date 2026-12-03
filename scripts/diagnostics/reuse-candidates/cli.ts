/**
 * 只读复用候选清单诊断命令：对比两个 Git 提交之间的组件采用成对计数与净增候选，
 * 不修改源码、基线或工作区文件。
 *
 * 用法：pnpm run diagnostic:reuse-candidates <baseRev> <headRev> [--json]
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  collectBackendReuseCandidates,
  formatBackendReuseCandidatesSection,
  type BackendReuseCandidatesReport,
} from './backendCandidates';
import {
  collectFrontendReuseCandidates,
  formatFrontendReuseCandidatesSection,
  type FrontendReuseCandidatesReport,
} from './frontendCandidates';
import { createReuseCandidateGitContext } from './gitTreeReader';

export interface ReuseCandidatesReport {
  readonly version: 1;
  readonly base: {
    readonly ref: string;
    readonly commit: string;
  };
  readonly head: {
    readonly ref: string;
    readonly commit: string;
  };
  readonly frontend: FrontendReuseCandidatesReport;
  readonly backend: BackendReuseCandidatesReport;
}

export interface CliIo {
  readonly cwd?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

const USAGE_TEXT =
  '用法: pnpm run diagnostic:reuse-candidates <baseRev> <headRev> [--json]';

interface ParsedCliArgs {
  readonly baseRev: string;
  readonly headRev: string;
  readonly json: boolean;
}

function parseCliArgs(rawArgs: readonly string[]): ParsedCliArgs {
  let json = false;
  const positionals: string[] = [];

  for (const arg of rawArgs) {
    if (arg === '--') continue;
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`未知参数 "${arg}"。\n${USAGE_TEXT}`);
    }
    positionals.push(arg);
  }

  if (positionals.length === 0) {
    throw new Error(`缺少必需输入 baseRev 与 headRev。\n${USAGE_TEXT}`);
  }
  if (positionals.length === 1) {
    throw new Error(`缺少必需输入 headRev（已提供 baseRev="${positionals[0]}"）。\n${USAGE_TEXT}`);
  }
  if (positionals.length > 2) {
    throw new Error(`参数过多：只接受 <baseRev> 与 <headRev> 两个提交参数。\n${USAGE_TEXT}`);
  }

  return {
    baseRev: positionals[0],
    headRev: positionals[1],
    json,
  };
}

export function generateReuseCandidatesReport(
  repoRoot: string,
  baseRev: string,
  headRev: string,
): ReuseCandidatesReport {
  const context = createReuseCandidateGitContext(repoRoot, baseRev, headRev);
  return {
    version: 1,
    base: {
      ref: context.base.ref,
      commit: context.base.commit,
    },
    head: {
      ref: context.head.ref,
      commit: context.head.commit,
    },
    frontend: collectFrontendReuseCandidates(context),
    backend: collectBackendReuseCandidates(context),
  };
}

export function formatReuseCandidatesReport(report: ReuseCandidatesReport): string {
  const lines: string[] = [
    '# 共享能力复用候选清单（只读诊断）',
    '',
    `- 基准提交 (baseRev): ${report.base.ref} (${report.base.commit})`,
    `- 目标提交 (headRev): ${report.head.ref} (${report.head.commit})`,
    '',
    ...formatFrontendReuseCandidatesSection(report.frontend),
    ...formatBackendReuseCandidatesSection(report.backend),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}

export function runReuseCandidatesCli(rawArgs: readonly string[], io: CliIo = {}): number {
  const repoRoot = io.cwd ?? process.cwd();
  const writeOut = io.stdout ?? ((text: string) => process.stdout.write(text));
  const writeErr = io.stderr ?? ((text: string) => process.stderr.write(text));

  try {
    const parsed = parseCliArgs(rawArgs);
    const report = generateReuseCandidatesReport(repoRoot, parsed.baseRev, parsed.headRev);
    if (parsed.json) {
      writeOut(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      writeOut(formatReuseCandidatesReport(report));
    }
    return 0;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    writeErr(`${message}\n`);
    return 1;
  }
}

function main(): void {
  const exitCode = runReuseCandidatesCli(process.argv.slice(2));
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
