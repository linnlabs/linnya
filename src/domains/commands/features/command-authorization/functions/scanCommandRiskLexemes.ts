import type {
  CommandRiskLexicalScan,
  CommandRiskLexicalSegment,
} from '../definitions/commandRiskRule';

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
}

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

/**
 * 读 `<<` 后面的分隔符单词。任何引号或反斜杠都让正文不再展开（与 zsh 一致）；
 * 引号不闭合时 Shell 自己会报语法错误，这里返回 undefined，按普通重定向处理。
 */
function readHeredocDelimiter(
  command: string,
  start: number,
): { readonly word: string; readonly quoted: boolean; readonly end: number } | undefined {
  let index = start;
  while (command[index] === ' ' || command[index] === '\t') index += 1;
  let word = '';
  let quoted = false;
  while (index < command.length) {
    const character = command[index];
    if (/\s/u.test(character) || ';|&()<>'.includes(character)) break;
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
  return word.length > 0 ? { word, quoted, end: index } : undefined;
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
    const candidate = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (candidate === heredoc.delimiter) return { body: lines.join('\n'), end: lineEnd };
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

  const finishToken = (): void => {
    if (!tokenStarted) return;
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
  /** 从换行后的位置读完所有待读 heredoc 正文，返回最后一个结束行末尾（换行符或命令末尾）的位置。 */
  const consumeHeredocBodies = (start: number): number => {
    let position = start;
    let lastEnd = start;
    for (const heredoc of pendingHeredocs) {
      const read = readHeredocBody(command, position, heredoc);
      // 正文可能被 Shell 当作脚本执行（交给 bash、管道给 sh 等），按命令重新扫描；
      // 分隔符不带引号时，正文里的命令替换无论交给谁都会先执行。
      appendNestedSegments(scanSegments(read.body, platform, shellSemantics, 'unquoted'));
      if (heredoc.expandsBody) {
        appendNestedSegments(scanSegments(read.body, platform, shellSemantics, 'heredoc_text'));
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

    if (mode === 'single') {
      if (character === "'") {
        if (params.platform === 'windows' && next === "'") {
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
          index = consumeHeredocBodies(index + 1) - 1;
        }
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
      finishSegment('substitution');
      continue;
    }
    if (character === ')' || character === '}') {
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
