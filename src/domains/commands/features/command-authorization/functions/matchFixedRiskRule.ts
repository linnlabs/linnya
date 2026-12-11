import {
  CommandRiskRuleCatalogSchema,
  type CommandRiskEvaluation,
  type CommandRiskExecutionScope,
  type CommandRiskRuleCatalog,
  type CommandRiskRuleMatcher,
} from '../definitions/commandRiskRule';
import { scanCommandRiskLexemes } from './scanCommandRiskLexemes';
import { commandSegmentFacts, executableLookupKey } from './rules/commandRiskLexicalFacts';
import {
  MACOS_COMMAND_RISK_CATALOG,
  matchesMacosRiskRule,
} from './rules/macos';
import {
  WINDOWS_COMMAND_RISK_CATALOG,
  matchesWindowsRiskRule,
} from './rules/windows';

export function resolveFixedRiskRuleCatalog(
  platform: 'macos' | 'windows',
): CommandRiskRuleCatalog {
  return platform === 'macos'
    ? MACOS_COMMAND_RISK_CATALOG
    : WINDOWS_COMMAND_RISK_CATALOG;
}

function matchesRule(params: {
  readonly platform: 'macos' | 'windows';
  readonly matcher: CommandRiskRuleMatcher;
  readonly scan: ReturnType<typeof scanCommandRiskLexemes>;
  readonly shellSemanticsId: string;
  readonly executionScope?: CommandRiskExecutionScope;
}): boolean {
  return params.platform === 'macos'
    ? matchesMacosRiskRule(params.matcher, params.scan, params.executionScope)
    : matchesWindowsRiskRule(
      params.matcher,
      params.scan,
      params.shellSemanticsId,
    );
}

type CommandFacts = ReturnType<typeof commandSegmentFacts>;
type EmbeddedScript = {
  readonly script: string;
  readonly shellSemantics: 'zsh' | 'powershell' | 'cmd';
};

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh']);
const WSL_OPTIONS_WITH_VALUE = new Set([
  '-d', '--distribution', '--distribution-id', '-u', '--user', '--cd', '--shell-type',
]);

/** `bash -c 'script'`（含 -lc、-ec 等组合选项）与 `bash <<< 'script'`；两个平台都按 POSIX 语法展开。 */
function findPosixShellScript(tokens: readonly string[]): string | undefined {
  const commandIndex = tokens.findIndex(token => /^-[^-]*c[^-]*$/u.test(token));
  const script = commandIndex >= 0 ? tokens[commandIndex + 1] : undefined;
  if (script) return script;
  const hereStringIndex = tokens.indexOf('<<<');
  return hereStringIndex >= 0 ? tokens[hereStringIndex + 1] : undefined;
}

/**
 * Windows 传参时给含空白的参数加双引号（`"` 与 `\` 前加反斜杠）。`$`、反引号不转义：
 * Linux Shell 收到后会照常展开它们，扫描也要看到。
 */
function quoteWindowsArgument(token: string): string {
  if (token.length > 0 && !/[\s"]/u.test(token)) return token;
  return `"${token.replace(/(["\\])/gu, '\\$1')}"`;
}

/**
 * `wsl [选项] 命令…`：不带 --exec 时 wsl 把其余参数拼回一行交给 Linux 默认 Shell，`&&`、`|`、
 * `$(…)` 在那里才生效，所以按 Windows 传参规则拼回后当 POSIX 脚本扫描；带 --exec 时直接执行，
 * 同样扫描只会多切出段、多命中。--install、--unregister 等管理选项不运行 Linux 命令。
 */
function findWslCommandLine(tokens: readonly string[]): string | undefined {
  let index = 1;
  while (index < tokens.length) {
    const option = tokens[index].toLocaleLowerCase('en-US');
    if (WSL_OPTIONS_WITH_VALUE.has(option)) {
      index += 2;
      continue;
    }
    if (option === '--' || option === '-e' || option === '--exec') {
      index += 1;
      break;
    }
    if (option === '--system') {
      index += 1;
      continue;
    }
    if (option.startsWith('-')) return undefined;
    break;
  }
  const commandLine = tokens.slice(index);
  return commandLine.length > 0 ? commandLine.map(quoteWindowsArgument).join(' ') : undefined;
}

function findEmbeddedScript(params: {
  readonly platform: 'macos' | 'windows';
  readonly shellSemantics: CommandFacts['shellSemantics'];
  readonly tokens: readonly string[];
}): EmbeddedScript | undefined {
  const firstToken = params.tokens[0];
  if (!firstToken) return undefined;
  const executable = executableLookupKey(firstToken, params.platform, params.shellSemantics);

  if (params.shellSemantics === 'zsh' && executable === 'eval') {
    return { script: params.tokens.slice(1).join(' '), shellSemantics: 'zsh' };
  }
  // Windows 上装了 Git Bash、MSYS 或 WSL 时，bash/sh/zsh（含 .exe 与完整路径）同样执行 POSIX 脚本。
  if (POSIX_SHELLS.has(executable)) {
    const script = findPosixShellScript(params.tokens);
    return script ? { script, shellSemantics: 'zsh' } : undefined;
  }
  if (params.platform === 'macos') return undefined;

  if (executable === 'wsl') {
    const script = findWslCommandLine(params.tokens);
    return script ? { script, shellSemantics: 'zsh' } : undefined;
  }
  if (executable === 'iex' || executable === 'invoke-expression') {
    return {
      script: params.tokens.slice(1).join(' '),
      shellSemantics: 'powershell',
    };
  }
  if (executable === 'cmd') {
    const commandIndex = params.tokens.findIndex(token => /^\/(?:c|k)/iu.test(token));
    if (commandIndex < 0) return undefined;
    const switchToken = params.tokens[commandIndex];
    const attachedScript = switchToken.slice(2);
    const script = [attachedScript, ...params.tokens.slice(commandIndex + 1)]
      .filter(part => part.length > 0)
      .join(' ');
    return script ? { script, shellSemantics: 'cmd' } : undefined;
  }
  if (executable !== 'powershell' && executable !== 'pwsh') {
    return undefined;
  }
  const commandIndex = params.tokens.findIndex(token => (
    /^-(?:c|command|commandwithargs)$/iu.test(token)
  ));
  const script = commandIndex >= 0
    ? params.tokens.slice(commandIndex + 1).join(' ')
    : '';
  return script ? { script, shellSemantics: 'powershell' } : undefined;
}

/** 没有 `-c`、没有脚本文件参数（或带 `-s`）的 Shell 从标准输入读脚本。 */
function readsScriptFromStdin(
  tokens: readonly string[],
  platform: 'macos' | 'windows',
): boolean {
  const firstToken = tokens[0];
  if (!firstToken || !POSIX_SHELLS.has(executableLookupKey(firstToken, platform))) return false;
  let readsStdinOption = false;
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '-' || token === '--') return true;
    if (/^[-+][oO]$/u.test(token)) {
      index += 1;
      continue;
    }
    if (/^[-+]/u.test(token)) {
      if (/^-[^-]*c/u.test(token)) return false;
      if (/^-[^-]*s/u.test(token)) readsStdinOption = true;
      continue;
    }
    if (token === '<<<' || token === '<' || token === '<<') return false;
    return readsStdinOption;
  }
  return true;
}

/**
 * 管道左边只打印字面参数时，这些参数就是右边 Shell 执行的脚本：POSIX 的 `echo`/`printf`，
 * 以及 PowerShell 的 `echo`/`Write-Output`（每个参数是一行输出）。其他来源（cat 文件、程序输出）
 * 无法静态得知内容，保持原有判断，不改成拒绝。
 */
function findPipedLiteralScript(params: {
  readonly platform: 'macos' | 'windows';
  readonly producer: CommandFacts | undefined;
  readonly consumerTokens: readonly string[];
}): EmbeddedScript | undefined {
  const producer = params.producer;
  if (!producer || !readsScriptFromStdin(params.consumerTokens, params.platform)) return undefined;
  const tokens = producer.executableTokens;
  let script: string | undefined;
  if (producer.shellSemantics === 'zsh' && (producer.executable === 'echo' || producer.executable === 'printf')) {
    let start = 1;
    if (producer.executable === 'echo') {
      while (start < tokens.length && /^-[neE]+$/u.test(tokens[start])) start += 1;
    } else if (tokens[start] === '--') {
      start += 1;
    }
    script = tokens.slice(start).join(' ');
  } else if (
    producer.shellSemantics === 'powershell'
    && (producer.executable === 'echo' || producer.executable === 'write-output')
  ) {
    script = tokens.slice(1).filter(token => !token.startsWith('-')).join('\n');
  }
  return script && script.trim().length > 0 ? { script, shellSemantics: 'zsh' } : undefined;
}

type RiskScanExpansion =
  | {
      readonly status: 'complete';
      readonly scan: ReturnType<typeof scanCommandRiskLexemes>;
    }
  | {
      readonly status: 'analysis_incomplete';
    };

function expandLiteralShellWrappers(
  scan: ReturnType<typeof scanCommandRiskLexemes>,
  depth = 0,
): RiskScanExpansion {
  const segments: Array<(typeof scan.segments)[number]> = [];
  let previousFacts: CommandFacts | undefined;
  for (const segment of scan.segments) {
    const facts = commandSegmentFacts(segment, scan.platform);
    if (facts.analysisStatus !== 'complete') {
      return { status: 'analysis_incomplete' };
    }
    const producer = previousFacts;
    previousFacts = facts;
    const embedded = findEmbeddedScript({
      platform: scan.platform,
      shellSemantics: facts.shellSemantics,
      tokens: facts.executableTokens,
    }) ?? findEmbeddedScript({
      platform: scan.platform,
      shellSemantics: segment.shellSemantics,
      tokens: facts.originalTokens,
    }) ?? (
      segment.separatorBefore === 'pipe'
        ? findPipedLiteralScript({
          platform: scan.platform,
          producer,
          consumerTokens: facts.executableTokens,
        })
        : undefined
    );
    segments.push(segment);
    if (!embedded) continue;
    // 最深一层仍含可静态展开的 Shell 脚本，说明风险分析没有完成；继续放行会让
    // 多层 bash/cmd/PowerShell 包装绕过固定规则，因此这里明确失败关闭。
    if (depth >= 4) return { status: 'analysis_incomplete' };

    const nested = expandLiteralShellWrappers(scanCommandRiskLexemes({
      command: embedded.script,
      platform: scan.platform,
      shellSemantics: embedded.shellSemantics,
    }), depth + 1);
    if (nested.status !== 'complete') return nested;
    segments.push(...nested.scan.segments.map((nestedSegment, index) => ({
      ...nestedSegment,
      separatorBefore: index === 0
        ? 'substitution' as const
        : nestedSegment.separatorBefore,
    })));
  }
  return { status: 'complete', scan: { ...scan, segments } };
}

/**
 * catalog 作为 unknown 进入，是为了让打包制品损坏和版本错配也走稳定业务失败，
 * 而不是因为 TypeScript 源码曾经合法就默认运行时一定完整。
 */
export function matchFixedRiskRule(params: {
  readonly command: string;
  readonly platform: 'macos' | 'windows';
  readonly shellSemanticsId: string;
  readonly catalog?: unknown;
  readonly executionScope?: CommandRiskExecutionScope;
}): CommandRiskEvaluation {
  return evaluateFixedRiskScan({
    scan: scanCommandRiskLexemes({
      command: params.command,
      platform: params.platform,
      shellSemantics: params.platform === 'macos' ? 'zsh' : 'powershell',
    }),
    platform: params.platform,
    shellSemanticsId: params.shellSemanticsId,
    catalog: params.catalog,
    executionScope: params.executionScope,
  });
}

function evaluateFixedRiskScan(params: {
  readonly scan: ReturnType<typeof scanCommandRiskLexemes>;
  readonly platform: 'macos' | 'windows';
  readonly shellSemanticsId: string;
  readonly catalog?: unknown;
  readonly executionScope?: CommandRiskExecutionScope;
}): CommandRiskEvaluation {
  const parsedCatalog = CommandRiskRuleCatalogSchema.safeParse(
    params.catalog ?? resolveFixedRiskRuleCatalog(params.platform),
  );
  if (!parsedCatalog.success) {
    return { status: 'unavailable', code: 'risk_catalog_invalid' };
  }
  const catalog = parsedCatalog.data;
  if (
    catalog.platform !== params.platform
    || !catalog.shell_semantics_ids.includes(params.shellSemanticsId)
  ) {
    return { status: 'unavailable', code: 'unsupported_risk_context' };
  }

  const expanded = expandLiteralShellWrappers(params.scan);
  if (expanded.status !== 'complete') {
    return { status: 'unavailable', code: 'risk_matcher_failed' };
  }
  const scan = expanded.scan;
  try {
    const findings = catalog.rules
      .filter(rule => matchesRule({
        platform: params.platform,
        matcher: rule.matcher,
        scan,
        shellSemanticsId: params.shellSemanticsId,
        executionScope: params.executionScope,
      }))
      .map(rule => ({
        ruleId: rule.id,
        category: rule.category,
        priority: rule.priority,
      }))
      .sort((left, right) => (
        right.priority - left.priority || left.ruleId.localeCompare(right.ruleId)
      ));
    return findings.length > 0
      ? { status: 'matched', findings }
      : { status: 'not_matched' };
  } catch {
    return { status: 'unavailable', code: 'risk_matcher_failed' };
  }
}
