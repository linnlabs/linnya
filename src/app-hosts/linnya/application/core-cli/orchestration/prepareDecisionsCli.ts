import type {
  BackendPluginCliAccessPlan, BackendPluginCliPreparation, BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import type { DecisionMaterial, DecisionProposal } from '@app/schemas/conversation-decisions';
import type { ConversationDecisions, DecisionCaller } from '../../conversation-decisions';
import { PhysicalFileReadError, resolveConversationFilePath, type PhysicalFileReaderPort } from '../../file-read';
import type { DecisionMaterialPinner } from '../../../adapters/conversation-decisions';
import {
  DECISIONS_USAGE, parseDecisionDraftFile, parseDecisionsCommand,
  type DecisionDraft, type DecisionMaterialArgument, type DecisionsCommand,
} from '../functions/parseDecisionsCommand';
import {
  formatDecision, formatDecisionAnswered, formatDecisionCreated, formatDecisionForwarded, formatDecisionList, formatDecisionWithdrawn,
} from '../functions/formatDecisions';

const NO_ACCESS: BackendPluginCliAccessPlan = {
  internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
};
const fail = (stderr: string, exitCode = 1): BackendPluginCliResult => ({ exitCode, stdout: '', stderr: `${stderr}\n` });
const succeed = (stdout: string): BackendPluginCliResult => ({ exitCode: 0, stdout, stderr: '' });

/**
 * 提交、撤回和转交申报 `conversationDecisions`：只往人面前放一件事，只读档也允许；
 * 带材料时另按原件申报读取权限，决策卡不能成为绕过读取限制的通道。
 * 主控答复会改变另一段对话接下来做什么，按写入申报，只读档不能用。
 */
export function decisionsAccess(command: DecisionsCommand): BackendPluginCliAccessPlan {
  switch (command.kind) {
    case 'list':
    case 'show': return { ...NO_ACCESS, internalDataAccess: 'required' };
    case 'answer': return { ...NO_ACCESS, internalDataAccess: 'write' };
    case 'withdraw': return { ...NO_ACCESS, conversationDecisions: 'write' };
    // 转交会读取另一段对话的提案，并在回执里显示标题。
    case 'forward': return { ...NO_ACCESS, conversationDecisions: 'write', internalDataAccess: 'required' };
    case 'create': return {
      ...NO_ACCESS,
      conversationDecisions: 'write',
      internalDataAccess: command.materials.some(material => material.kind === 'document') ? 'required' : 'none',
      conversationFiles: 'file' in command.content || command.materials.some(material => material.kind !== 'document') ? 'read' : 'none',
    };
  }
}

async function readDraft(
  content: Extract<DecisionsCommand, { kind: 'create' }>['content'], conversationRoot: string, fileReader: PhysicalFileReaderPort,
): Promise<DecisionDraft> {
  if ('draft' in content) return content.draft;
  const absolutePath = resolveConversationFilePath(conversationRoot, content.file);
  if (!absolutePath) throw new Error('--file 只能读取对话工作目录里的文件。');
  try {
    const file = await fileReader.readFile({ absolutePath, scope: { kind: 'conversation', rootPath: conversationRoot } });
    if (file.kind !== 'text') throw new Error('--file 须是 JSON 文本文件。');
    return parseDecisionDraftFile(file.text);
  } catch (error) {
    // 物理读取错误可能带本机路径，命令输出只说结论。
    if (error instanceof PhysicalFileReadError) throw new Error(`无法读取 --file 指定的文件：${error.code}`);
    throw error;
  }
}

async function pinMaterial(
  material: DecisionMaterialArgument,
  context: { readonly pin: DecisionMaterialPinner; readonly conversationRoot: string; readonly projectId: string | undefined },
): Promise<DecisionMaterial> {
  const image = async (reference: string) => {
    const pinned = await context.pin.image(context.conversationRoot, reference);
    if (!pinned) throw new Error(`读不到图片 ${reference}。只支持对话工作目录里的 PNG、JPEG、WebP 等图片文件。`);
    return pinned;
  };
  switch (material.kind) {
    case 'image': return { kind: 'image', title: material.title, image: await image(material.path) };
    case 'comparison': return {
      kind: 'comparison', title: material.title, before: await image(material.before), after: await image(material.after),
    };
    case 'document': {
      const document = context.projectId ? await context.pin.document(context.projectId, material.path) : null;
      if (!document) throw new Error(`当前项目里没有文档 ${material.path}。`);
      return { kind: 'document', title: document.path.slice(document.path.lastIndexOf('/') + 1), ...document };
    }
  }
}

function toProposal(draft: DecisionDraft, materials: readonly DecisionMaterial[]): DecisionProposal {
  return {
    title: draft.title, change: draft.change, approach: draft.approach?.trim() || null, reason: draft.reason,
    options: draft.options.map(option => ({ id: option.id, label: option.label, detail: option.detail?.trim() || null })),
    recommended_option_id: draft.recommend?.trim() || null,
    meanwhile: draft.meanwhile?.trim() || null,
    materials: [...materials],
  };
}

export interface DecisionsCliPorts {
  readonly decisions: () => ConversationDecisions | undefined;
  readonly pin: DecisionMaterialPinner;
  readonly readOrigin: (agentRunId: string | undefined, conversationId: string | undefined) => Promise<DecisionCaller | null>;
  readonly fileReader: PhysicalFileReaderPort;
}

/** 这条命令拿不到数据库连接，只有决策卡用例和材料读取，申报的权限之外没有别的可写。 */
export function prepareDecisionsCli(
  argv: readonly string[], conversationRoot: string, ports: DecisionsCliPorts,
): BackendPluginCliPreparation {
  if (argv.length === 1 && argv[0] === '--help') return { status: 'completed', result: succeed(`${DECISIONS_USAGE}\n`) };
  let command: DecisionsCommand;
  try {
    command = parseDecisionsCommand(argv);
  } catch (error) {
    return { status: 'completed', result: fail(`${error instanceof Error ? error.message : '参数无效'}\n${DECISIONS_USAGE}`, 2) };
  }
  return { status: 'ready', plan: {
    access: decisionsAccess(command),
    async execute({ conversationId, agentRunId, projectId, signal }) {
      signal.throwIfAborted();
      const decisions = ports.decisions();
      if (!decisions) return fail('决策卡当前不可用。', 69);
      const caller = await ports.readOrigin(agentRunId, conversationId);
      if (!caller) return fail('无法核对发起命令的运行，不能使用决策卡。', 77);
      switch (command.kind) {
        case 'list': return succeed(formatDecisionList(await decisions.listVisible(caller), command.all));
        case 'show': {
          const listing = await decisions.findVisible(caller, command.id);
          return listing ? succeed(formatDecision(listing)) : fail('没有这张决策卡，或本对话无权查看。');
        }
        case 'create': {
          let proposal: DecisionProposal;
          try {
            const draft = await readDraft(command.content, conversationRoot, ports.fileReader);
            const context = { pin: ports.pin, conversationRoot, projectId };
            proposal = toProposal(draft, await Promise.all(command.materials.map(material => pinMaterial(material, context))));
          } catch (error) {
            return fail(error instanceof Error ? error.message : '无法读取提案或材料。', 2);
          }
          signal.throwIfAborted();
          const created = await decisions.create(caller, proposal, command.replaces);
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
