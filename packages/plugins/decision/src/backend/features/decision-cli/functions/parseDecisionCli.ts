import { z } from 'zod';
import { ResearchRunArgsSchema } from '@app/schemas';
import { asksForLinnyaCommandHelp } from '@app/schemas/linnya-commands';
import { DecisionModelSchema, DecisionRecommendationSchema, DecisionUpdateSchema, DecisionScenariosSchema, DecisionActionPlanSchema, DecisionActionResolutionSchema, DecisionActionWithdrawalRequestSchema, DecisionOptionCheckSchema, DecisionActionProgressSchema, DecisionActionReviewRequestSchema } from '../../../../shared';
import { parseDecisionActionCli } from './parseDecisionActionCli';

const USAGE = `  linnya decision create --json '<model>'
  linnya decision research prepare <decision-id> --expected-revision <n> --json '<research scope>'
  linnya decision research read|receive <request-id>
  linnya decision research list <decision-id>
  linnya decision list
  linnya decision read <decision-id> [--revision <n>]
  linnya decision export <decision-id> --expected-revision <n>
  linnya decision delivery <decision-id> --expected-revision <n> (current saved recommendation; deterministic delivery artifact)
  linnya decision compare <decision-id> --from <revision> --to <revision>
  linnya decision update <decision-id> --expected-revision <n> --json '<update>'
  linnya decision recommend <decision-id> --expected-revision <n> --json '<recommendation>'
  linnya decision simulate <decision-id> --expected-revision <n> --json '<scenarios>'
  linnya decision check <decision-id> --expected-revision <n> --json '<optionIds>' [--full] (compact read-only preview; --full for structure)
  linnya decision action plan <decision-id> --expected-revision <n> --json '<plan>'
  linnya decision action progress <decision-id> <action-id> --expected-revision <n> --json '<planRevision, summary, origin, actualCost; optional sourceQuote/update>'
  linnya decision action review <decision-id> <action-id> --expected-revision <n> --json '<reason, origin, full plan; optional sourceQuote>'
  linnya decision action resolve <decision-id> <action-id> --expected-revision <n> --json '<result with optional update>'
  linnya decision action withdraw <decision-id> <action-id> --expected-revision <n> --json '<reason, origin; optional reportId/sourceQuote/update>'
`;
const RULES = `For larger JSON, replace --json '<...>' with --input file.json: a file in the conversation directory, or on this computer when you run it from a terminal.
Use skill decision-exploration references/record.md for JSON shapes.
Commands operate only in the current project. read/recommendationStatus=current is not correctness certification.
`;

/** 命令名认得出就只给这条命令的写法，认不出才列全部；写错参数时的提示用同一份。 */
export function formatDecisionCliHelp(argv: readonly string[]): string {
  const words = argv.filter(word => !['help', '--help', '-h'].includes(word));
  for (const length of [2, 1]) {
    if (words.length < length) continue;
    const prefix = `  linnya decision ${words.slice(0, length).join(' ')} `;
    const lines = USAGE.split('\n').filter(line => `${line} `.startsWith(prefix));
    if (lines.length) return `${lines.join('\n')}\n${RULES}`;
  }
  return `linnya decision — decision records of the current project (prototype)\n${USAGE}${RULES}`;
}

function parseJson(value: string): unknown { return JSON.parse(value); }
const positiveInteger = z.coerce.number().int().positive();
const decisionId = z.string().uuid();

export function parseDecisionCli(argv: readonly string[]) {
  if (!argv.length || asksForLinnyaCommandHelp(argv)) return { kind: 'help', text: formatDecisionCliHelp(argv) } as const;
  const [command, ...suppliedRest] = argv;
  const full = command === 'check' && suppliedRest[suppliedRest.length - 1] === '--full';
  const rest = full ? suppliedRest.slice(0, -1) : suppliedRest;
  if (command === 'action') return parseDecisionActionCli(rest);
  if (command === 'research') {
    const [operation, id, ...flags] = rest;
    if ((operation === 'read' || operation === 'receive' || operation === 'list') && flags.length === 0) {
      if (operation === 'read') return { kind: 'research_read', id: decisionId.parse(id) } as const;
      if (operation === 'receive') return { kind: 'research_receive', id: decisionId.parse(id) } as const;
      return { kind: 'research_list', id: decisionId.parse(id) } as const;
    }
    if (operation === 'prepare' && flags.length === 4 && flags[0] === '--expected-revision' && (flags[2] === '--json' || flags[2] === '--input')) {
      const common = { id: decisionId.parse(id), expectedRevision: positiveInteger.parse(flags[1]) };
      if (flags[2] === '--input') return { kind: 'file', filePath: z.string().min(1).parse(flags[3]), operation: { kind: 'research_prepare', ...common } } as const;
      return { kind: 'research_prepare', ...common,
        scope: ResearchRunArgsSchema.parse(parseJson(z.string().parse(flags[3]))) } as const;
    }
    throw new Error(`Invalid research arguments.\n${formatDecisionCliHelp(argv)}`);
  }
  if (command === 'list' && rest.length === 0) return { kind: 'list' } as const;
  if (command === 'create' && rest.length === 2 && rest[0] === '--input') {
    return { kind: 'file', filePath: z.string().min(1).parse(rest[1]), operation: { kind: 'create' } } as const;
  }
  if (command === 'create' && rest.length === 2 && rest[0] === '--json') {
    return { kind: 'create', model: DecisionModelSchema.parse(parseJson(z.string().parse(rest[1]))) } as const;
  }
  if (command === 'read' && (rest.length === 1 || (rest.length === 3 && rest[1] === '--revision'))) {
    return {
      kind: 'read', id: decisionId.parse(rest[0]),
      revision: rest.length === 3 ? positiveInteger.parse(rest[2]) : undefined,
    } as const;
  }
  if (command === 'export' && rest.length === 3 && rest[1] === '--expected-revision') {
    return { kind: 'export', id: decisionId.parse(rest[0]), expectedRevision: positiveInteger.parse(rest[2]) } as const;
  }
  if (command === 'delivery' && rest.length === 3 && rest[1] === '--expected-revision') {
    return { kind: 'delivery', id: decisionId.parse(rest[0]), expectedRevision: positiveInteger.parse(rest[2]) } as const;
  }
  if (command === 'compare' && rest.length === 5 && rest[1] === '--from' && rest[3] === '--to') {
    return { kind: 'compare', id: decisionId.parse(rest[0]), fromRevision: positiveInteger.parse(rest[2]), toRevision: positiveInteger.parse(rest[4]) } as const;
  }
  if ((command === 'update' || command === 'recommend' || command === 'simulate' || command === 'check') && rest.length === 5
    && rest[1] === '--expected-revision' && (rest[3] === '--json' || rest[3] === '--input')) {
    const common = { id: decisionId.parse(rest[0]), expectedRevision: positiveInteger.parse(rest[2]) };
    if (rest[3] === '--input') {
      if (command === 'check') return { kind: 'file', filePath: z.string().min(1).parse(rest[4]), operation: { kind: 'check', ...common, full } } as const;
      return { kind: 'file', filePath: z.string().min(1).parse(rest[4]), operation: { kind: command, ...common } } as const;
    }
    const payload = parseJson(z.string().parse(rest[4]));
    if (command === 'check') return { kind: 'check', ...common, full, request: DecisionOptionCheckSchema.parse(payload) } as const;
    if (command === 'simulate') return { kind: 'simulate', ...common, scenarios: DecisionScenariosSchema.parse(payload) } as const;
    return command === 'update'
      ? { kind: 'update', ...common, update: DecisionUpdateSchema.parse(payload) } as const
      : { kind: 'recommend', ...common, recommendation: DecisionRecommendationSchema.parse(payload) } as const;
  }
  throw new Error(`Invalid arguments.\n${formatDecisionCliHelp(argv)}`);
}

export type DecisionCliCommand = ReturnType<typeof parseDecisionCli>;
export type InlineDecisionCliCommand = Exclude<DecisionCliCommand, { readonly kind: 'file' }>;

/** 文件 IO 在 access plan 准入后进行；解析仍复用与内联 JSON 相同的业务 schema。 */
export function parseDecisionFilePayload(
  command: Extract<DecisionCliCommand, { readonly kind: 'file' }>,
  content: string,
): InlineDecisionCliCommand {
  const payload = parseJson(content);
  if (command.operation.kind === 'create') {
    return { kind: 'create', model: DecisionModelSchema.parse(payload) };
  }
  const { id, expectedRevision } = command.operation;
  if (command.operation.kind === 'check') {
    return { kind: 'check', id, expectedRevision, full: command.operation.full, request: DecisionOptionCheckSchema.parse(payload) };
  }
  if (command.operation.kind === 'action_plan') {
    return { kind: 'action_plan', id, expectedRevision, plan: DecisionActionPlanSchema.parse(payload) };
  }
  if (command.operation.kind === 'action_progress') {
    return { kind: 'action_progress', id, expectedRevision, actionId: command.operation.actionId, progress: DecisionActionProgressSchema.parse(payload) };
  }
  if (command.operation.kind === 'action_review') {
    return { kind: 'action_review', id, expectedRevision, actionId: command.operation.actionId, review: DecisionActionReviewRequestSchema.parse(payload) };
  }
  if (command.operation.kind === 'action_resolve') {
    return { kind: 'action_resolve', id, expectedRevision, actionId: command.operation.actionId, resolution: DecisionActionResolutionSchema.parse(payload) };
  }
  if (command.operation.kind === 'action_withdraw') {
    return { kind: 'action_withdraw', id, expectedRevision, actionId: command.operation.actionId, withdrawal: DecisionActionWithdrawalRequestSchema.parse(payload) };
  }
  if (command.operation.kind === 'research_prepare') {
    return { kind: 'research_prepare', id, expectedRevision, scope: ResearchRunArgsSchema.parse(payload) };
  }
  if (command.operation.kind === 'simulate') {
    return { kind: 'simulate', id, expectedRevision, scenarios: DecisionScenariosSchema.parse(payload) };
  }
  return command.operation.kind === 'update'
    ? { kind: 'update', id, expectedRevision, update: DecisionUpdateSchema.parse(payload) }
    : { kind: 'recommend', id, expectedRevision, recommendation: DecisionRecommendationSchema.parse(payload) };
}
