import type {
  CommandRiskLexicalScan,
  CommandRiskLexicalSegment,
} from '../definitions/commandRiskRule';
import { commandSegmentFacts } from './rules/commandRiskLexicalFacts';

/**
 * `heredoc_text` 用于不带引号分隔符的 heredoc 正文：Shell 不把其中的引号当引号，
 * 只执行 `$(…)` 和反引号，因此这里只从这两种展开里找命令。
 */
type QuoteMode = 'unquoted' | 'single' | 'double' | 'heredoc_text';
type Separator = CommandRiskLexicalSegment['separatorBefore'];
type ShellSemantics = 'zsh' | 'powershell' | 'cmd';

interface SubstitutionFrame {
  readonly resumeMode: QuoteMode;
  readonly closingCharacter: ')' | '`';
}

interface PendingHeredoc {
  readonly delimiter: string;
  readonly stripLeadingTabs: boolean;
  /** 分隔符不带引号时，Shell 会执行正文里的 `$(…)` 和反引号。 */
  readonly expandsBody: boolean;
  /**
   * 分隔符是整个加引号的普通单词（`'EOF'` / `"EOF"`），且 `<<` 不在任何命令替换、子 Shell、
   * 花括号或进程替换里。只有这时正文才可能是纯数据。
   */
  readonly plainQuotedAtTopLevel: boolean;
  /** 带 `<<` 的命令段在 segments 里的位置（读到换行时它已经切出）。 */
  readonly segmentIndex: number;
}

/**
 * 把输入当数据、不当 Shell 命令执行的程序。封闭列表：不在表里的一律重新扫描正文，
 * 因为 at、ssh、docker exec、sudo -s、source /dev/stdin 等都会把标准输入当命令执行。
 */
const HEREDOC_DATA_CONSUMERS = /^(?:python(?:3(?:\.\d+)?)?|node|ruby|perl|cat|tee|jq|wc|grep)$/u;

/**
 * 出现在命令位置时，正文流向就无法只看当前管道判断：循环或条件体的输出可能在 `done | bash`
 * 处才交给 Shell；函数、别名、hash 能把 cat 这样的名字换成别的程序；exec/coproc 会改接文件描述符。
 * 整条命令里只要出现一次，就不再把任何 heredoc 正文当数据跳过。
 */
const HEREDOC_FLOW_CHANGING_COMMANDS = new Set([
  'for', 'foreach', 'while', 'until', 'if', 'case', 'select', 'repeat', 'function', 'coproc',
  'then', 'do', 'else', 'elif', 'alias', 'hash', 'enable', 'disable', 'autoload', 'exec',
]);
/** 可以出现在上面这些词前面、不改变其含义的前缀。 */
const COMMAND_POSITION_PREFIXES = new Set(['!', 'time', 'noglob', 'nocorrect', 'builtin', 'command']);
const ZSH_ASSIGNMENT_TOKEN = /^[A-Za-z_][A-Za-z0-9_]*\+?=/u;

/**
 * 风险规则只需要找到字面量命令段，不需要执行或完整解释 Shell。这里故意只处理
 * 引号、常见连接符、命令替换和 heredoc；无法静态理解的展开仍交给真实 Shell，不能把本扫描
 * 器的结果宣传成安全证明。
 */
export function scanCommandRiskLexemes(params: {
  readonly command: string;
  readonly platform: 'macos' | 'windows';
  readonly shellSemantics: ShellSemantics;
}): CommandRiskLexicalScan {
  return {
    command: params.command,
    platform: params.platform,
    segments: scanSegments(params.command, params.platform, params.shellSemantics, 'unquoted'),
  };
}

/** `$((…))` / `((…))` 里的 `<<` 是移位运算，不是 heredoc；返回闭合 `))` 中第二个 `)` 的位置。 */
function findArithmeticEnd(command: string, start: number): number {
  let depth = 2;
  for (let index = start; index < command.length; index += 1) {
    if (command[index] === '(') depth += 1;
    if (command[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return command.length;
}

function findBracketArithmeticEnd(command: string, start: number): number {
  let depth = 1;
  for (let index = start; index < command.length; index += 1) {
    if (command[index] === '[') depth += 1;
    if (command[index] === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return command.length;
}

/**
 * 读 `<<` 后面的分隔符单词。任何引号或反斜杠都让正文不再展开（与 zsh 一致）；
 * 引号不闭合时 Shell 自己会报语法错误，这里返回 undefined，按普通重定向处理。
 */
function readHeredocDelimiter(
  command: string,
  start: number,
): {
  readonly word: string;
  readonly quoted: boolean;
  readonly plainQuoted: boolean;
  readonly end: number;
} | undefined {
  let index = start;
  while (command[index] === ' ' || command[index] === '\t') index += 1;
  const wordStart = index;
  let word = '';
  let quoted = false;
  while (index < command.length) {
    const character = command[index];
    // zsh 只以空格、制表符、换行和元字符分词；`\r` 属于单词，`'EOF'\r` 的结束行是 `EOF\r`。
    if (character === ' ' || character === '\t' || character === '\n' || ';|&()<>'.includes(character)) break;
    if (character === '$' && (command[index + 1] === "'" || command[index + 1] === '"')) {
      // `$'EOF'` / `$"EOF"` 去掉引号后同样是 EOF。
      index += 1;
      continue;
    }
    if (character === "'") {
      const close = command.indexOf("'", index + 1);
      if (close < 0) return undefined;
      word += command.slice(index + 1, close);
      quoted = true;
      index = close + 1;
      continue;
    }
    if (character === '"') {
      let close = index + 1;
      while (close < command.length && command[close] !== '"') {
        if (command[close] === '\\' && close + 1 < command.length) {
          word += command[close + 1];
          close += 2;
        } else {
          word += command[close];
          close += 1;
        }
      }
      if (close >= command.length) return undefined;
      quoted = true;
      index = close + 1;
      continue;
    }
    if (character === '\\' && index + 1 < command.length) {
      word += command[index + 1];
      quoted = true;
      index += 2;
      continue;
    }
    word += character;
    index += 1;
  }
  if (word.length === 0) return undefined;
  const raw = command.slice(wordStart, index);
  const plainQuoted = /^'[A-Za-z0-9_.-]+'$/u.test(raw) || /^"[A-Za-z0-9_.-]+"$/u.test(raw);
  return { word, quoted, plainQuoted, end: index };
}

/**
 * 正文到与分隔符完全相同的一行为止（`<<-` 先去掉行首制表符）；没有结束行时延续到命令末尾。
 * 正文必须在这里截断，否则正文里的撇号会被当成引号，吞掉结束行之后的真实命令。
 */
function readHeredocBody(
  command: string,
  start: number,
  heredoc: PendingHeredoc,
): { readonly body: string; readonly end: number } {
  const lines: string[] = [];
  let position = start;
  while (true) {
    const newline = command.indexOf('\n', position);
    const lineEnd = newline < 0 ? command.length : newline;
    const raw = command.slice(position, lineEnd);
    const line = heredoc.stripLeadingTabs ? raw.replace(/^\t+/u, '') : raw;
    // 必须与 zsh 一样逐字比较：对正文在哪结束的判断一旦和 Shell 不同，后面的真实命令就可能被当成正文。
    if (line === heredoc.delimiter) return { body: lines.join('\n'), end: lineEnd };
    lines.push(line);
    if (lineEnd >= command.length) return { body: lines.join('\n'), end: command.length };
    position = lineEnd + 1;
  }
}

function scanSegments(
  command: string,
  platform: 'macos' | 'windows',
  shellSemantics: ShellSemantics,
  initialMode: 'unquoted' | 'heredoc_text',
): CommandRiskLexicalSegment[] {
  const params = { command, platform, shellSemantics };
  const segments: CommandRiskLexicalSegment[] = [];
  const tokens: string[] = [];
  const substitutions: SubstitutionFrame[] = [];
  const pendingHeredocs: PendingHeredoc[] = [];
  let token = '';
  let tokenStarted = false;
  let mode: QuoteMode = initialMode;
  let separatorBefore: Separator = 'start';
  let arithmeticEnd = -1;
  // 子 Shell、花括号、进程替换的嵌套层数；出现无法配对的右括号（如 case 分支）后不再认定顶层。
  let groupDepth = 0;
  let groupsUnbalanced = false;
  /** 见 HEREDOC_FLOW_CHANGING_COMMANDS；函数定义 `name()` 与进程替换 `<(…)`/`>(…)` 同样设置。 */
  let heredocDataSkipDisabled = false;
  /** 当前这一行第一个命令段在 segments 里的位置。 */
  let lineStart = 0;
  const atTopLevel = (): boolean => substitutions.length === 0 && groupDepth === 0 && !groupsUnbalanced;
  /**
   * 正文流向的命令都只把输入当数据：从带 `<<` 的命令段往前沿管道（和其中的替换）找到这条管道的起点，
   * 往后一直到行尾（含进程替换等），每段去掉 wrapper 后都在封闭列表里。`;`、`&&` 之前的命令拿不到正文，
   * 不参与判断；之后同一行的命令一律算进来，宁可多扫。
   */
  const bodyReachesOnlyDataConsumers = (segmentIndex: number): boolean => {
    if (segmentIndex < lineStart || segmentIndex >= segments.length) return false;
    let pipelineStart = segmentIndex;
    while (
      pipelineStart > lineStart
      && (segments[pipelineStart].separatorBefore === 'pipe' || segments[pipelineStart].separatorBefore === 'substitution')
    ) {
      pipelineStart -= 1;
    }
    return segments.slice(pipelineStart).every(segment => {
      const facts = commandSegmentFacts(segment, platform);
      return facts.analysisStatus === 'complete' && HEREDOC_DATA_CONSUMERS.test(facts.executable);
    });
  };

  const finishToken = (): void => {
    if (!tokenStarted) return;
    if (
      HEREDOC_FLOW_CHANGING_COMMANDS.has(token)
      && tokens.every(previous => COMMAND_POSITION_PREFIXES.has(previous) || ZSH_ASSIGNMENT_TOKEN.test(previous))
    ) {
      heredocDataSkipDisabled = true;
    }
    tokens.push(token);
    token = '';
    tokenStarted = false;
  };
  const finishSegment = (nextSeparator: Separator): void => {
    finishToken();
    if (tokens.length > 0) {
      segments.push({
        tokens: [...tokens],
        separatorBefore,
        shellSemantics: params.shellSemantics,
      });
      tokens.length = 0;
    }
    separatorBefore = nextSeparator;
  };
  const beginSubstitution = (
    closingCharacter: SubstitutionFrame['closingCharacter'],
    consumedCharacters: number,
  ): number => {
    finishSegment('substitution');
    substitutions.push({ resumeMode: mode, closingCharacter });
    mode = 'unquoted';
    return consumedCharacters;
  };
  // finishSegment 在闭包里改写 separatorBefore，循环里直接比较会被类型收窄成初始值。
  const pendingSeparator = (): Separator => separatorBefore;
  const beginDollarParen = (index: number): number => {
    if (command[index + 2] === '(') arithmeticEnd = Math.max(arithmeticEnd, findArithmeticEnd(command, index + 3));
    return beginSubstitution(')', 1);
  };
  /** 正文单独扫描后接在本行命令之后；第一段标成替换，表示它来自嵌套内容而不是本行的延续。 */
  const appendNestedSegments = (nested: readonly CommandRiskLexicalSegment[]): void => {
    nested.forEach((segment, nestedIndex) => {
      segments.push(nestedIndex === 0 ? { ...segment, separatorBefore: 'substitution' } : segment);
    });
  };
  /**
   * 从换行后的位置读完所有待读 heredoc 正文，返回最后一个结束行末尾（换行符或命令末尾）的位置。
   * `lineEndsCleanly`：这一行在顶层结束，行尾也没有等下一行命令的管道。
   */
  const consumeHeredocBodies = (start: number, lineEndsCleanly: boolean): number => {
    let position = start;
    let lastEnd = start;
    for (const heredoc of pendingHeredocs) {
      const read = readHeredocBody(command, position, heredoc);
      // 正文可能被 Shell 当作脚本执行（交给 bash、管道给 sh 等），按命令重新扫描；
      // 分隔符不带引号时，正文里的命令替换无论交给谁都会先执行。
      // 只有引号分隔、顶层、流向的命令都是数据程序时正文才是纯数据，例如 python3 - <<'EOF'。
      const bodyIsData = lineEndsCleanly
        && !heredocDataSkipDisabled
        && heredoc.plainQuotedAtTopLevel
        && bodyReachesOnlyDataConsumers(heredoc.segmentIndex);
      // 整体扫描之外再逐行各扫一遍：某一行里没闭合的引号只能吞掉这一行，不会吞掉后面几行的命令。
      // 逐行扫描只会多找到命令段，不会减少已有的命中。
      const bodyLines = read.body.split('\n');
      if (!bodyIsData) {
        appendNestedSegments(scanSegments(read.body, platform, shellSemantics, 'unquoted'));
        if (bodyLines.length > 1) {
          for (const line of bodyLines) appendNestedSegments(scanSegments(line, platform, shellSemantics, 'unquoted'));
        }
      }
      if (heredoc.expandsBody) {
        appendNestedSegments(scanSegments(read.body, platform, shellSemantics, 'heredoc_text'));
        if (bodyLines.length > 1) {
          for (const line of bodyLines) appendNestedSegments(scanSegments(line, platform, shellSemantics, 'heredoc_text'));
        }
      }
      lastEnd = read.end;
      position = Math.min(read.end + 1, command.length);
    }
    pendingHeredocs.length = 0;
    return lastEnd;
  };

  for (let index = 0; index < params.command.length; index += 1) {
    const character = params.command[index];
    const next = params.command[index + 1];

    if (mode === 'heredoc_text') {
      if (character === '\\' && next !== undefined) {
        index += 1;
      } else if (character === '$' && next === '(') {
        index += beginDollarParen(index);
      } else if (character === '`') {
        index += beginSubstitution('`', 0);
      }
      continue;
    }

    if (
      params.shellSemantics === 'zsh'
      && (mode === 'unquoted' || mode === 'double')
      && character === '$'
      && next === '['
    ) {
      // zsh 的旧算术写法 `$[1<<2]` 里的 `<<` 同样是移位。
      arithmeticEnd = Math.max(arithmeticEnd, findBracketArithmeticEnd(command, index + 2));
    }

    if (mode === 'single') {
      if (character === "'") {
        // `''` 在单引号里表示一个撇号只是 PowerShell 的写法；Windows 上 bash -c 展开的 POSIX
        // 脚本里 `'a''b'` 是两段相连的引号，按 POSIX 读。
        if (params.shellSemantics === 'powershell' && next === "'") {
          token += "'";
          index += 1;
        } else {
          mode = 'unquoted';
        }
      } else {
        token += character;
      }
      continue;
    }

    if (mode === 'double') {
      if (params.shellSemantics !== 'cmd' && character === '$' && next === '(') {
        index += beginDollarParen(index);
        continue;
      }
      if (params.shellSemantics === 'zsh' && character === '`') {
        index += beginSubstitution('`', 0);
        continue;
      }
      if (character === '"') {
        mode = 'unquoted';
        continue;
      }

      const escapeCharacter = params.shellSemantics === 'zsh'
        ? '\\'
        : params.shellSemantics === 'powershell' ? '`' : '^';
      if (character === escapeCharacter && next !== undefined) {
        if (next === '\n' || next === '\r') {
          index += 1;
        } else {
          token += next;
          index += 1;
        }
        continue;
      }
      token += character;
      continue;
    }

    const currentSubstitution = substitutions[substitutions.length - 1];
    if (
      currentSubstitution
      && character === currentSubstitution.closingCharacter
    ) {
      finishSegment('chain');
      mode = currentSubstitution.resumeMode;
      substitutions.pop();
      continue;
    }
    if (params.shellSemantics !== 'cmd' && character === '$' && next === '(') {
      index += beginDollarParen(index);
      continue;
    }
    if (params.shellSemantics === 'zsh' && character === '`') {
      index += beginSubstitution('`', 0);
      continue;
    }

    if (params.shellSemantics !== 'cmd' && character === "'") {
      tokenStarted = true;
      mode = 'single';
      continue;
    }
    if (character === '"') {
      tokenStarted = true;
      mode = 'double';
      continue;
    }

    const escapeCharacter = params.shellSemantics === 'zsh'
      ? '\\'
      : params.shellSemantics === 'powershell' ? '`' : '^';
    if (character === escapeCharacter && next !== undefined) {
      if (next === '\n' || next === '\r') {
        index += 1;
      } else {
        tokenStarted = true;
        token += next;
        index += 1;
      }
      continue;
    }

    if (params.shellSemantics !== 'cmd' && character === '#' && !tokenStarted) {
      while (
        index + 1 < params.command.length
        && params.command[index + 1] !== '\n'
        && params.command[index + 1] !== '\r'
      ) {
        index += 1;
      }
      continue;
    }
    if (/\s/u.test(character)) {
      if (character === '\n' || character === '\r') {
        // 行尾的 `|` 仍在等下一行的命令（`curl … |` 换行 `sh`），换行不能把它改成普通分隔。
        const pipeAwaitsCommand = params.shellSemantics === 'zsh'
          && tokens.length === 0 && !tokenStarted && pendingSeparator() === 'pipe';
        if (!pipeAwaitsCommand) finishSegment('chain');
        if (character === '\n' && pendingHeredocs.length > 0) {
          // 回到最后一个结束行末尾的换行符，由循环把它当普通换行处理。
          index = consumeHeredocBodies(index + 1, !pipeAwaitsCommand && atTopLevel()) - 1;
        }
        lineStart = segments.length;
      } else {
        finishToken();
      }
      continue;
    }
    if (character === ';') {
      finishSegment('chain');
      continue;
    }
    if (character === '|') {
      finishSegment('pipe');
      if (next === '|') index += 1;
      continue;
    }
    if (character === '&') {
      if (next === '&') {
        finishSegment('chain');
        index += 1;
      } else if (
        params.shellSemantics === 'powershell'
        && tokens.length === 0
        && !tokenStarted
      ) {
        separatorBefore = separatorBefore === 'start' ? 'start' : separatorBefore;
      } else {
        finishSegment('chain');
      }
      continue;
    }
    if (character === '(' || character === '{') {
      if (params.shellSemantics === 'zsh' && character === '(' && next === '(') {
        arithmeticEnd = Math.max(arithmeticEnd, findArithmeticEnd(command, index + 2));
      }
      if (character === '(') {
        const previous = command[index - 1];
        // `name()` / `name ()` 定义函数；`<(`、`>(` 是进程替换。
        if (/^\s*\)/u.test(command.slice(index + 1)) || previous === '<' || previous === '>') {
          heredocDataSkipDisabled = true;
        }
      }
      groupDepth += 1;
      finishSegment('substitution');
      continue;
    }
    if (character === ')' || character === '}') {
      if (groupDepth > 0) groupDepth -= 1;
      else groupsUnbalanced = true;
      finishSegment('chain');
      continue;
    }
    if (params.shellSemantics === 'zsh' && character === '<' && next === '<') {
      finishToken();
      if (command[index + 2] === '<') {
        // here-string：后面的单词作为标准输入，交给 Shell 时由嵌套脚本展开处理。
        tokens.push('<<<');
        index += 2;
        continue;
      }
      const stripLeadingTabs = command[index + 2] === '-';
      const delimiter = index > arithmeticEnd
        ? readHeredocDelimiter(command, index + (stripLeadingTabs ? 3 : 2))
        : undefined;
      tokens.push('<<');
      if (!delimiter) {
        index += 1;
        continue;
      }
      tokens.push(delimiter.word);
      pendingHeredocs.push({
        delimiter: delimiter.word,
        stripLeadingTabs,
        expandsBody: !delimiter.quoted,
        plainQuotedAtTopLevel: delimiter.plainQuoted && atTopLevel(),
        segmentIndex: segments.length,
      });
      index = delimiter.end - 1;
      continue;
    }
    if (character === '<' || character === '>') {
      finishToken();
      tokens.push(next === character ? `${character}${character}` : character);
      if (next === character) index += 1;
      continue;
    }

    tokenStarted = true;
    token += character;
  }

  finishSegment('chain');
  return segments;
}
