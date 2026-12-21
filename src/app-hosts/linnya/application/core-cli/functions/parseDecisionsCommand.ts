import { parseArgs } from 'node:util';
import type { DecisionProposal } from '@app/schemas/conversation-decisions';

const PROPOSAL_USAGE = `linnya decisions create --title TEXT (--body TEXT | --body-file PATH.md) --option ID=TEXT --option ID=TEXT [--option-detail ID=TEXT] [--recommend ID] [--meanwhile TEXT] [--replaces CARD_ID]
Markdown 说明可写文字、表格、图片、链接（网页、workspace:/ 文档、对话文件、file:/// 本机文件）和代码块。
同一段并排两张图显示前后对比。html 和 svg 代码块可在卡片里直接运行，运行时不联网。
建议简短说明要改什么、为什么，再放要看的内容。说明文件、图片和相对路径从对话工作目录读取。
2–6 个选项，ID 用小写字母、数字、- 或 _。--option-detail 写选它会怎样，--meanwhile 写答复前先怎么做。
linnya decisions list [--all] | show CARD_ID | withdraw CARD_ID`;

export const DECISIONS_USAGE = `${PROPOSAL_USAGE}
linnya decisions answer CARD_ID --option ID [--note TEXT] [--accept-changed MATERIALS_REVISION]
linnya decisions answer CARD_ID --none --note TEXT [--accept-changed MATERIALS_REVISION]
linnya decisions forward CARD_ID --recommendation TEXT
只有主控的根前台运行可查看、答复或转交直接派出的对话中仍归主控处理的卡。材料有变化时，先用 show 核对，确认后将 materials_revision 的值传给 --accept-changed。
答复不批准命令，也不代表任务通过验收。`;

/** 外部终端没有主控命令，答复也要自己来读，单独给一份用法。 */
export const EXTERNAL_DECISIONS_USAGE = `${PROPOSAL_USAGE}
在终端后台运行 linnya decisions wait CARD_ID，用户答复时它输出答复并结束，卡片撤回或被替换时以退出码 6 结束。
Claude Code 用后台命令运行它，命令结束后会自动继续。Codex 把它当普通命令运行并留在后台终端，不加 & 或 nohup，后面接 && codex queue --thread "$CODEX_THREAD_ID" --message "决策卡已答复，请读取后继续"。
也可以在用户决定后用 show CARD_ID 读取。list 列出当前项目里外部 Agent 提出的、等用户决定或答复还没读取的卡。
要放图片或说明文件时，先运行一次 list，把文件复制到回执里的 conversation_directory，再用 --conversation 指定同一个 conversation_id 提卡。
只有用户能决定，不能替用户作答。答复不批准命令，也不代表任务通过验收。`;

export type DecisionsCommand =
  | { readonly kind: 'create'; readonly proposal: Omit<DecisionProposal, 'body' | 'materials'>;
      readonly source: { readonly body: string } | { readonly file: string }; readonly replaces: string | null }
  | { readonly kind: 'list'; readonly all: boolean }
  | { readonly kind: 'show' | 'withdraw'; readonly id: string }
  | { readonly kind: 'answer'; readonly id: string; readonly option: string | null; readonly note: string | null; readonly materialsRevision: string | null }
  | { readonly kind: 'forward'; readonly id: string; readonly recommendation: string };

/** 只按第一个等号切开：选项 ID 在前，选项文字里再出现等号不受影响。 */
function splitPair(flag: string, value: string): readonly [string, string] {
  const index = value.indexOf('=');
  const key = value.slice(0, index).trim();
  const rest = value.slice(index + 1).trim();
  if (index < 1 || !key || !rest) throw new Error(`${flag} 须写成 名称=内容，收到：${value}`);
  return [key, rest];
}

function parseCreate(args: string[]): DecisionsCommand {
  const { values } = parseArgs({ args, options: {
    title: { type: 'string' }, body: { type: 'string' }, 'body-file': { type: 'string' },
    option: { type: 'string', multiple: true }, 'option-detail': { type: 'string', multiple: true },
    recommend: { type: 'string' }, meanwhile: { type: 'string' }, replaces: { type: 'string' },
  } });
  const { title, body, 'body-file': file, 'option-detail': details } = values;
  if (!title) throw new Error('缺少 --title。');
  const source = body !== undefined && file === undefined ? { body }
    : file !== undefined && body === undefined ? { file } : null;
  if (!source) throw new Error('--body 和 --body-file 必须且只能选一个。');
  const detailById = new Map((details ?? []).map(value => splitPair('--option-detail', value)));
  const options = (values.option ?? []).map(value => {
    const [id, label] = splitPair('--option', value);
    const detail = detailById.get(id) ?? null;
    detailById.delete(id);
    return { id, label, detail };
  });
  if (detailById.size > 0) throw new Error(`--option-detail 指向不存在的选项：${[...detailById.keys()].join('、')}`);
  return {
    kind: 'create', replaces: values.replaces ?? null,
    source,
    proposal: { title, options, recommended_option_id: values.recommend?.trim() || null, meanwhile: values.meanwhile?.trim() || null },
  };
}

function oneCard(positionals: readonly string[]): string {
  if (positionals.length !== 1) throw new Error('须给出一个决策卡编号。');
  return positionals[0];
}

export function parseDecisionsCommand(argv: readonly string[]): DecisionsCommand {
  const [command, ...args] = argv;
  switch (command) {
    case 'create': return parseCreate(args);
    case 'list': {
      const { values } = parseArgs({ args, options: { all: { type: 'boolean' } } });
      return { kind: 'list', all: values.all ?? false };
    }
    case 'show':
    case 'withdraw': {
      const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
      return { kind: command, id: oneCard(positionals) };
    }
    case 'answer': {
      const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
        none: { type: 'boolean' }, option: { type: 'string' }, note: { type: 'string' }, 'accept-changed': { type: 'string' },
      } });
      if (values.none ? values.option !== undefined : !values.option?.trim()) throw new Error('--option 和 --none 必须且只能选一个。');
      if (values.none && !values.note?.trim()) throw new Error('几个方案都不合适时，请用 --note 写明要求。');
      if (values['accept-changed']?.trim() === '') throw new Error('--accept-changed 需要提供 show 显示的材料版本。');
      return { kind: 'answer', id: oneCard(positionals), option: values.option ?? null, note: values.note?.trim() || null,
        materialsRevision: values['accept-changed'] ?? null };
    }
    case 'forward': {
      const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { recommendation: { type: 'string' } } });
      const recommendation = values.recommendation?.trim();
      if (!recommendation) throw new Error('缺少 --recommendation：转交用户时须附上你的建议与理由。');
      return { kind: 'forward', id: oneCard(positionals), recommendation };
    }
    default: throw new Error(command ? `未知的 decisions 子命令：${command}` : '缺少 decisions 子命令。');
  }
}
