import { parseArgs } from 'node:util';
import { z } from 'zod';

export const DECISIONS_USAGE = `linnya decisions create --title TEXT --change TEXT --reason TEXT --option ID=TEXT --option ID=TEXT [--option-detail ID=TEXT] [--recommend ID] [--approach TEXT] [--meanwhile TEXT] [materials] [--replaces CARD_ID]
linnya decisions create --file proposal.json [materials] [--replaces CARD_ID]
  materials: [--image "TITLE=PATH"] [--compare "TITLE=BEFORE_PATH|AFTER_PATH"] [--document workspace:/PATH]
linnya decisions list [--all] | show CARD_ID | withdraw CARD_ID
linnya decisions answer CARD_ID --option ID [--note TEXT] [--accept-changed MATERIALS_REVISION]
linnya decisions forward CARD_ID --recommendation TEXT
决策卡请用户（或派出本对话的主控）在几个方案中选定一个，并留下记录；当场补充信息请用 ask 工具。
--change 写要改什么，--approach 写打算怎么改，--reason 写为什么；--option-detail 写选它会怎样；--meanwhile 写不等答复时先怎么做。
推荐哪个只用 --recommend（JSON 里的 recommend）标出，界面会注明；选项名会显示在按钮上，写短，不再加“推荐”二字。
2–6 个选项，ID 用小写字母、数字、- 或 _。图片路径相对对话工作目录。--option、--option-detail 和材料参数可重复。
文字较长，或含双引号、换行时，把内容写成对话工作目录里的 JSON 文件再用 --file（Windows PowerShell 会去掉参数里的双引号）：
{"title":"","change":"","approach":"","reason":"","options":[{"id":"a","label":"","detail":""},{"id":"b","label":"","detail":""}],"recommend":"a","meanwhile":""}
只有主控的根前台运行可查看、答复或转交直接派出的对话中仍归主控处理的卡。材料有变化时，先用 show 核对，确认后将 materials_revision 的值传给 --accept-changed。
选定方案不等于批准命令，也不等于任务通过验收。`;

/** 命令行参数和 JSON 文件收敛成同一份草稿；长度等业务限制由提案合同统一校验，不在这里重复。 */
const DraftSchema = z.object({
  title: z.string(),
  change: z.string(),
  approach: z.string().optional(),
  reason: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string(), detail: z.string().optional() }).strict()),
  recommend: z.string().optional(),
  meanwhile: z.string().optional(),
}).strict();
export type DecisionDraft = z.infer<typeof DraftSchema>;

export type DecisionMaterialArgument =
  | { readonly kind: 'image'; readonly title: string; readonly path: string }
  | { readonly kind: 'comparison'; readonly title: string; readonly before: string; readonly after: string }
  | { readonly kind: 'document'; readonly path: string };

export type DecisionsCommand =
  | { readonly kind: 'create'; readonly content: { readonly draft: DecisionDraft } | { readonly file: string };
      readonly materials: readonly DecisionMaterialArgument[]; readonly replaces: string | null }
  | { readonly kind: 'list'; readonly all: boolean }
  | { readonly kind: 'show' | 'withdraw'; readonly id: string }
  | { readonly kind: 'answer'; readonly id: string; readonly option: string; readonly note: string | null; readonly materialsRevision: string | null }
  | { readonly kind: 'forward'; readonly id: string; readonly recommendation: string };

/** 只按第一个等号切开：选项 ID 与材料标题在前，正文里再出现等号不受影响。 */
function splitPair(flag: string, value: string): readonly [string, string] {
  const index = value.indexOf('=');
  const key = value.slice(0, index).trim();
  const rest = value.slice(index + 1).trim();
  if (index < 1 || !key || !rest) throw new Error(`${flag} 须写成 名称=内容，收到：${value}`);
  return [key, rest];
}

function describeIssues(error: z.ZodError): string {
  return error.issues.map(issue => `${issue.path.join('.') || '内容'}：${issue.message}`).join('；');
}

export function parseDecisionDraftFile(text: string): DecisionDraft {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('--file 的内容不是有效的 JSON。');
  }
  const parsed = DraftSchema.safeParse(value);
  if (!parsed.success) throw new Error(`--file 的内容不符合要求：${describeIssues(parsed.error)}`);
  return parsed.data;
}

function parseMaterials(values: { image?: string[]; compare?: string[]; document?: string[] }): DecisionMaterialArgument[] {
  return [
    ...(values.compare ?? []).map(value => {
      const [title, paths] = splitPair('--compare', value);
      const [before, after, ...extra] = paths.split('|').map(item => item.trim());
      if (!before || !after || extra.length > 0) throw new Error('--compare 须写成 标题=改前图|改后图。');
      return { kind: 'comparison', title, before, after } as const;
    }),
    ...(values.image ?? []).map(value => {
      const [title, path] = splitPair('--image', value);
      return { kind: 'image', title, path } as const;
    }),
    ...(values.document ?? []).map(path => ({ kind: 'document', path } as const)),
  ];
}

function parseCreate(args: string[]): DecisionsCommand {
  const { values } = parseArgs({ args, options: {
    title: { type: 'string' }, change: { type: 'string' }, approach: { type: 'string' }, reason: { type: 'string' },
    option: { type: 'string', multiple: true }, 'option-detail': { type: 'string', multiple: true },
    recommend: { type: 'string' }, meanwhile: { type: 'string' },
    image: { type: 'string', multiple: true }, compare: { type: 'string', multiple: true }, document: { type: 'string', multiple: true },
    file: { type: 'string' }, replaces: { type: 'string' },
  } });
  const { file, replaces, image, compare, document, option, 'option-detail': details, ...text } = values;
  const common = { kind: 'create', materials: parseMaterials({ image, compare, document }), replaces: replaces ?? null } as const;
  if (file !== undefined) {
    if (option || details || Object.values(text).some(value => value !== undefined)) {
      throw new Error('--file 已包含提案文字，不能再同时给文字参数；材料与 --replaces 仍用参数给出。');
    }
    return { ...common, content: { file } };
  }
  const detailById = new Map((details ?? []).map(value => splitPair('--option-detail', value)));
  const options = (option ?? []).map(value => {
    const [id, label] = splitPair('--option', value);
    const detail = detailById.get(id);
    detailById.delete(id);
    return { id, label, ...(detail === undefined ? {} : { detail }) };
  });
  if (detailById.size > 0) throw new Error(`--option-detail 指向不存在的选项：${[...detailById.keys()].join('、')}`);
  const missing = (['title', 'change', 'reason'] as const).filter(name => text[name] === undefined);
  if (missing.length > 0) throw new Error(`缺少 ${missing.map(name => `--${name}`).join('、')}。`);
  const parsed = DraftSchema.safeParse({ ...text, options });
  if (!parsed.success) throw new Error(describeIssues(parsed.error));
  return { ...common, content: { draft: parsed.data } };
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
        option: { type: 'string' }, note: { type: 'string' }, 'accept-changed': { type: 'string' },
      } });
      if (!values.option) throw new Error('缺少 --option。');
      if (values['accept-changed']?.trim() === '') throw new Error('--accept-changed 需要提供 show 显示的材料版本。');
      return { kind: 'answer', id: oneCard(positionals), option: values.option, note: values.note?.trim() || null,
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
