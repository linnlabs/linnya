import {
  CommandRiskRuleCatalogSchema,
  type CommandRiskEvaluation,
  type CommandRiskExecutionScope,
  type CommandRiskRuleCatalog,
  type CommandRiskRuleMatcher,
} from '../definitions/commandRiskRule';
import { scanCommandRiskLexemes } from './scanCommandRiskLexemes';
import { commandSegmentFacts } from './rules/commandRiskLexicalFacts';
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

function findEmbeddedScript(params: {
  readonly platform: 'macos' | 'windows';
  readonly tokens: readonly string[];
}): {
  readonly script: string;
  readonly shellSemantics: 'zsh' | 'powershell' | 'cmd';
} | undefined {
  const executable = params.tokens[0]?.split(/[\\/]/u).pop()?.toLocaleLowerCase('en-US');
  if (!executable) return undefined;

  if (params.platform === 'macos') {
    if (executable === 'eval') {
      return { script: params.tokens.slice(1).join(' '), shellSemantics: 'zsh' };
    }
    if (!['sh', 'bash', 'zsh'].includes(executable)) return undefined;
    const commandIndex = params.tokens.findIndex(token => /^-[^-]*c[^-]*$/u.test(token));
    const script = commandIndex >= 0 ? params.tokens[commandIndex + 1] : undefined;
    if (script) return { script, shellSemantics: 'zsh' };
    // `bash <<< 'script'`：here-string 的单词就是 Shell 从标准输入读到的脚本。
    const hereStringIndex = params.tokens.indexOf('<<<');
    const hereString = hereStringIndex >= 0 ? params.tokens[hereStringIndex + 1] : undefined;
    return hereString ? { script: hereString, shellSemantics: 'zsh' } : undefined;
  }

  if (executable === 'iex' || executable === 'invoke-expression') {
    return {
      script: params.tokens.slice(1).join(' '),
      shellSemantics: 'powershell',
    };
  }
  if (executable === 'cmd' || executable === 'cmd.exe') {
    const commandIndex = params.tokens.findIndex(token => /^\/(?:c|k)/iu.test(token));
    if (commandIndex < 0) return undefined;
    const switchToken = params.tokens[commandIndex];
    const attachedScript = switchToken.slice(2);
    const script = [attachedScript, ...params.tokens.slice(commandIndex + 1)]
      .filter(part => part.length > 0)
      .join(' ');
    return script ? { script, shellSemantics: 'cmd' } : undefined;
  }
  if (!['powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'].includes(executable)) {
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
function readsScriptFromStdin(tokens: readonly string[]): boolean {
  const executable = tokens[0]?.split('/').pop();
  if (!executable || !['sh', 'bash', 'zsh'].includes(executable)) return false;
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
 * `echo 'rm -rf x' | bash`：管道左边是只打印字面参数的 echo/printf 时，这些参数就是右边 Shell
 * 执行的脚本。其他来源（cat 文件、程序输出）无法静态得知内容，保持原有判断，不改成拒绝。
 */
function findPipedLiteralScript(params: {
  readonly producerTokens: readonly string[] | undefined;
  readonly consumerTokens: readonly string[];
}): { readonly script: string; readonly shellSemantics: 'zsh' } | undefined {
  const producer = params.producerTokens;
  const producerExecutable = producer?.[0]?.split('/').pop();
  if (!producer || (producerExecutable !== 'echo' && producerExecutable !== 'printf')) return undefined;
  if (!readsScriptFromStdin(params.consumerTokens)) return undefined;
  let start = 1;
  if (producerExecutable === 'echo') {
    while (start < producer.length && /^-[neE]+$/u.test(producer[start])) start += 1;
  } else if (producer[start] === '--') {
    start += 1;
  }
  const script = producer.slice(start).join(' ');
  return script.trim().length > 0 ? { script, shellSemantics: 'zsh' } : undefined;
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
  let previousExecutableTokens: readonly string[] | undefined;
  for (const segment of scan.segments) {
    const facts = commandSegmentFacts(segment, scan.platform);
    if (facts.analysisStatus !== 'complete') {
      return { status: 'analysis_incomplete' };
    }
    const producerTokens = previousExecutableTokens;
    previousExecutableTokens = facts.executableTokens;
    const embedded = findEmbeddedScript({
      platform: scan.platform,
      tokens: facts.executableTokens,
    }) ?? findEmbeddedScript({
      platform: scan.platform,
      tokens: facts.originalTokens,
    }) ?? (
      scan.platform === 'macos' && segment.separatorBefore === 'pipe'
        ? findPipedLiteralScript({ producerTokens, consumerTokens: facts.executableTokens })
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
