interface CanvasCommandUsage {
  /** `linnya canvas` 后面的写法。 */
  readonly usage: string;
  readonly summary: string;
  /** 只在这条命令自己的 --help 里给的规则。 */
  readonly rules?: readonly string[];
}

/** 每条命令的用法只登记一次：总帮助、单条帮助和写错时的提示都从这里取。 */
const COMMANDS = {
  read: {
    usage: 'read <画布>',
    summary: '画布概览：卡片、连线、分区、提交序号；大画布只给各卡摘要',
  },
  show: {
    usage: 'show <画布> <cN|eN>',
    summary: '一张卡的全文或一条线的属性，带修改时要用的 revision',
  },
  find: {
    usage: 'find <画布> [文字] [--tag 标签名] [--status 标签名]',
    summary: '按正文、标题和标签找卡',
    rules: ['文字、--tag、--status 至少给一个，可以同时用。'],
  },
  neighbors: {
    usage: 'neighbors <画布> <cN> [--depth 1]',
    summary: '相邻的卡与连线，--depth 可到 8',
  },
  region: {
    usage: 'region <画布> <方位>',
    summary: '九宫格里的一块',
    rules: ['方位：左上、上方、右上、左侧、正中、右侧、左下、下方、右下。'],
  },
  check: { usage: 'check <画布>', summary: '检查重叠、交叉与离群，不移动任何卡' },
  groups: { usage: 'groups <画布>', summary: '改动组，以及要用户确认的批次结果' },
  changes: {
    usage: 'changes <画布> (--after <提交序号> | --since "2026-11-11 19:20")',
    summary: '某次读取之后谁改了什么',
    rules: [
      '提交序号和时间取自 read、show 的输出。complete 为 false 表示更早的记录已裁剪，改用 read。',
    ],
  },
  receipt: {
    usage: 'receipt <画布> <request-id>',
    summary: '查一次写入的原始回执',
    rules: ['响应丢失时用它核对，不要换新的 request-id 再写一次。'],
  },
  apply: {
    usage: 'apply <画布> --ops-file batch.json --request-id <自定编号> [--dry-run]',
    summary: '按操作数组新增、修改、连接、删除，一次原子提交',
    rules: [
      '--ops-file 是 UTF-8 JSON 操作数组，每批最多 500 项。对话里从会话目录算起，外部终端里是本机文件。',
      '最小的批次：[{"op":"add","text":"第一张卡"}]。全部操作与示例见技能 canvas 的 references/operations.md。',
      '每个写动作用新的 request-id；重试同一动作时原样重用编号和文件。',
      '改动合成一组，用户可在画布里撤回。大批删除或移动返回 pending：尚未执行，等用户在画布里允许，不要换写法绕过。',
    ],
  },
  arrange: {
    usage:
      'arrange <画布> --request-id <自定编号> [--algorithm tree|grid|layered] [--scope c1,c2] [--direction right|down] [--columns 3] [--sections-per-line 4] [--follow-section-links] [--dry-run]',
    summary: '自动排布',
    rules: [
      '不写 --scope 会排整张画布。整理新增的卡时写明它们的编号，避免挪动原有的卡。',
      '大批移动返回 pending：尚未执行，等用户在画布里允许。',
    ],
  },
  render: {
    usage:
      'render <画布> [--format png|jpeg] [--width 1440] [--height 900] [--theme light|dark] [--scope c1,c2 | --region 方位]',
    summary: '出一张图，返回 conversation:/ 地址',
  },
} as const satisfies Readonly<Record<string, CanvasCommandUsage>>;

export type CanvasCommandName = keyof typeof COMMANDS;

export function isCanvasCommandName(name: string): name is CanvasCommandName {
  return Object.prototype.hasOwnProperty.call(COMMANDS, name);
}

/** 写错时直接给出这条命令的写法；命令名本身不对就列出有哪些。 */
export function canvasCliUsageHint(name: string | undefined): string {
  return name !== undefined && isCanvasCommandName(name)
    ? `用法：linnya canvas ${COMMANDS[name].usage}`
    : `可用的命令：${Object.keys(COMMANDS).join('、')}。各自的写法见 linnya canvas --help。`;
}

export function formatCanvasCliHelp(name?: CanvasCommandName): string {
  if (name) {
    const { usage, summary, rules = [] }: CanvasCommandUsage = COMMANDS[name];
    return [`linnya canvas ${usage}`, `${summary}。`, ...rules].join('\n');
  }
  return [
    'linnya canvas — 读写 Linnya 画布（不是 JSON Canvas）',
    '<画布> 写 workspace:/目录/画布.canvas。成功时 stdout 是一个 JSON。写之前先读技能 canvas；外部终端里用 linnya skills read canvas。',
    '运行 linnya canvas <命令> --help 查看该命令的规则。',
    '',
    ...Object.values(COMMANDS).flatMap(({ usage, summary }) => [
      `linnya canvas ${usage}`,
      `    ${summary}`,
    ]),
  ].join('\n');
}
