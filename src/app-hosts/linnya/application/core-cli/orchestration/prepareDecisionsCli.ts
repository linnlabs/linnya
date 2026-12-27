import type { CoreCliFilePreparation } from '../../plugin-cli-shell-bridge';
import type {
  BackendPluginCliPreparation, BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { DecisionProposalSchema, type DecisionMaterial } from '@app/schemas/conversation-decisions';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import { decisionsAccess, type PreparedDecision } from '../functions/decisionsAccess';
import type { ConversationDecisions, DecisionCaller } from '../../conversation-decisions';
import { PhysicalFileReadError, resolveConversationFilePath, type PhysicalFileReaderPort } from '../../file-read';
import type { DecisionMaterialPinner } from '../../../adapters/conversation-decisions';
import { DECISIONS_USAGE, EXTERNAL_DECISIONS_USAGE, parseDecisionsCommand, type DecisionsCommand } from '../functions/parseDecisionsCommand';
import { decisionReferences, type DecisionReference } from '../functions/decisionReferences';
import {
  formatDecision, formatDecisionAnswered, formatDecisionCreated, formatDecisionForwarded, formatDecisionList, formatDecisionWithdrawn,
} from '../functions/formatDecisions';

const fail = (stderr: string, exitCode = 1): BackendPluginCliResult => ({ exitCode, stdout: '', stderr: `${stderr}\n` });
const succeed = (stdout: string): BackendPluginCliResult => ({ exitCode: 0, stdout, stderr: '' });

/** 先固定正文再申报权限。执行时不重读说明文件，避免正文在两次读取之间换成另一组引用。 */
async function readProposalBody(path: string, root: string, reader: PhysicalFileReaderPort): Promise<string> {
  const absolutePath = resolveConversationFilePath(root, path);
  if (!absolutePath || !isPathInsideRoot(root, absolutePath)) throw new Error('--body-file 只能读取对话工作目录里的文件。');
  try {
    const file = await reader.readFile({ absolutePath, scope: { kind: 'conversation', rootPath: root } });
    if (file.kind !== 'text') throw new Error('--body-file 须是 Markdown 文本。');
    return file.text;
  } catch (error) {
    if (error instanceof PhysicalFileReadError) throw new Error(`请检查 --body-file 是否为对话目录内可读的文本文件。${error.code}`);
    throw error;
  }
}

function withBody(command: Extract<DecisionsCommand, { kind: 'create' }>, text: string): PreparedDecision {
  const body = DecisionProposalSchema.shape.body.safeParse(text);
  if (!body.success) throw new Error('说明须为 1–20000 字的 Markdown 正文。');
  return { ...command, body: body.data, references: decisionReferences(body.data) };
}

async function pinMaterial(
  reference: DecisionReference,
  context: { readonly pin: DecisionMaterialPinner; readonly conversationRoot: string; readonly signal: AbortSignal; readonly projectId: string | undefined },
): Promise<DecisionMaterial> {
  const { kind, href, title, address } = reference;
  switch (kind) {
    case 'image': {
      if (href.startsWith('file:')) throw new Error('请先将图片复制到对话工作目录，再用相对路径引用。');
      const image = await context.pin.image(context.conversationRoot, href);
      if (!image) throw new Error('请检查图片是否存在、位于对话工作目录内且为支持的图片格式（如 PNG、JPEG、WebP）。');
      return { kind, href, title, image };
    }
    case 'file': {
      const file = await context.pin.file(context.conversationRoot, href.startsWith('file:') ? address : href, context.signal);
      return { kind, href, title, ...file };
    }
    case 'document': {
      const document = context.projectId ? await context.pin.document(context.projectId, href) : null;
      if (!document) throw new Error('请核对当前项目的文档地址，不能引用目录。');
      return { kind, href, title, ...document };
    }
  }
}

export interface DecisionsCliPorts {
  readonly decisions: () => ConversationDecisions | undefined;
  readonly pin: DecisionMaterialPinner;
  readonly readOrigin: (
    agentRunId: string | undefined, conversationId: string | undefined, externalSender: DecisionCaller['externalSender'],
  ) => Promise<DecisionCaller | null>;
  readonly fileReader: PhysicalFileReaderPort;
}

/** 这条命令拿不到数据库连接，只有决策卡用例和材料读取，申报的权限之外没有别的可写。 */
export function prepareDecisionsCli(
  argv: readonly string[], conversationRoot: string, externalTool: boolean, ports: DecisionsCliPorts,
): BackendPluginCliPreparation | CoreCliFilePreparation {
  const usage = externalTool ? EXTERNAL_DECISIONS_USAGE : DECISIONS_USAGE;
  if (argv.length === 1 && argv[0] === '--help') return { status: 'completed', result: succeed(`${usage}\n`) };
  let command: PreparedDecision;
  try {
    const parsed = parseDecisionsCommand(argv);
    if (parsed.kind === 'create') {
      const { source } = parsed;
      if ('file' in source) return {
        status: 'requires_file',
        inputFiles: [{ option: '--body-file', path: source.file }],
        async prepare() {
          try {
            return ready(withBody(parsed, await readProposalBody(source.file, conversationRoot, ports.fileReader)));
          } catch (error) {
            return { status: 'completed', result: fail(error instanceof Error ? error.message : '参数无效', 2) };
          }
        },
      };
      command = withBody(parsed, source.body);
    } else command = parsed;
  } catch (error) {
    return { status: 'completed', result: fail(`${error instanceof Error ? error.message : '参数无效'}\n${usage}`, 2) };
  }
  // 外部 Agent 只能请用户决定。替人作答和转交是主控的职责，它没有这个身份。
  if (externalTool && (command.kind === 'answer' || command.kind === 'forward')) {
    return { status: 'completed', result: fail(`外部 Agent 不能使用 decisions ${command.kind}，请用户在 Linnya 里决定。`, 77) };
  }
  return ready(command);

  function ready(command: PreparedDecision): BackendPluginCliPreparation {
    return { status: 'ready', plan: {
      access: decisionsAccess(command),
      async execute({ conversationId, agentRunId, projectId, signal, externalSender }) {
        signal.throwIfAborted();
        const decisions = ports.decisions();
        if (!decisions) return fail('决策卡当前不可用。', 69);
        const caller = externalTool && !externalSender
          ? null : await ports.readOrigin(agentRunId, conversationId, externalTool ? externalSender ?? null : null);
        if (!caller) return fail('无法核对发起命令的运行，不能使用决策卡。', 77);
        switch (command.kind) {
          case 'list': return succeed(formatDecisionList(await decisions.listVisible(caller), command.all));
          case 'show': {
            const listing = await decisions.findVisible(caller, command.id);
            return listing ? succeed(formatDecision(listing)) : fail(externalTool
              ? '当前项目没有这张由外部 Agent 提出的决策卡。' : '没有这张决策卡，或本对话无权查看。');
          }
          case 'create': {
            const materials: DecisionMaterial[] = [];
            const problems: string[] = [];
            // 逐项检查，避免一次打开几十份大文件。整张卡要么完整提交，要么一次报齐需修正的地址。
            for (const reference of command.references) {
              signal.throwIfAborted();
              try {
                materials.push(await pinMaterial(reference, { pin: ports.pin, conversationRoot, projectId, signal }));
              } catch (error) {
                signal.throwIfAborted();
                problems.push(`${reference.address}：${error instanceof Error ? error.message : '无法读取。'}`);
              }
            }
            if (problems.length) return fail(problems.join('\n'), 2);
            signal.throwIfAborted();
            const created = await decisions.create(caller, { ...command.proposal, body: command.body, materials }, command.replaces);
            return created.ok ? succeed(formatDecisionCreated(created.value, command.replaces)) : fail(created.message);
          }
          case 'withdraw': {
            const withdrawn = await decisions.withdraw(caller, command.id);
            return withdrawn.ok ? succeed(formatDecisionWithdrawn(withdrawn.value)) : fail(withdrawn.message);
          }
          case 'forward': {
            const forwarded = await decisions.forward(caller, command.id, command.recommendation);
            return forwarded.ok ? succeed(formatDecisionForwarded(forwarded.value)) : fail(forwarded.message);
          }
          case 'answer': {
            const answered = await decisions.answerAsLead(caller, command.id, {
              option_id: command.option, note: command.note, materials_revision: command.materialsRevision,
            });
            if (answered.ok) return succeed(formatDecisionAnswered(answered.value, command.option));
            if (answered.code !== 'materials_changed') return fail(answered.message);
            const latest = await decisions.findVisible(caller, command.id);
            return latest ? fail(`${answered.message}\n${formatDecision(latest)}`) : fail('没有这张决策卡，或本对话无权查看。');
          }
        }
      },
    } };
  }
}
