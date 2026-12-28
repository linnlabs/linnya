import { ConversationOriginSchema, type ProjectOverviewActor } from '@app/schemas';
import type { LinnyaLocale } from '@app/localization';
import type { WorkspaceMessageKey, WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';
import { formatSubrunActorLabel } from '@/domains/workspace/functions/formatSubrunActorLabel';
import type { ProjectOverviewSortKey } from '../definitions/projectOverview';

/**
 * Agent 显示名。null 是默认 Agent，显示为 Linnya Agent；其他 Agent 用注册表里的名字，
 * 查不到（例如所属插件已停用）时显示注册表 ID。“Linnya AI”只是 Linnya 全部 AI 功能的泛称，不作为任何 Agent 的名字。
 */
export function resolveProjectOverviewAgentName(
  agentId: string | null,
  agentNames: ReadonlyMap<string, string>,
  message: WorkspaceMessageResolver,
): string {
  if (agentId === null) return message('workspace.projectOverview.actor.defaultAgent');
  return agentNames.get(agentId) ?? agentId;
}

/**
 * 对话列表里执行者的显示名。入口值（目前只有 Linnya CLI 创建的对话）与注册表 Agent 共用一个取值空间
 * （见 `projectConversationActorIds`），入口显示为文件页“来源”里同一个外部入口的名字，其余按 Agent 名。
 */
export function resolveProjectConversationActorName(
  actorId: string | null,
  agentName: (agentId: string | null) => string,
  message: WorkspaceMessageResolver,
): string {
  const origin = ConversationOriginSchema.safeParse(actorId);
  if (origin.success) return message('workspace.projectOverview.actor.external');
  return agentName(actorId);
}

/**
 * 名字由调用方查好：插件从插件注册表查，查不到时统称“插件”；主运行的 Agent 见 `resolveProjectOverviewAgentName`。
 * 子运行显示为发起它的 Agent 的子任务（`rootAgentName`，同样按 Agent 显示名规则查）：子 Agent 是 Agent 内部的协作，
 * 没有面向用户的名字。查不回发起者的历史记录为 null，只显示“子任务”。
 * 经命令行的改动：调用方报了名称就显示这个名称（例如 Claude Code），没报沿用入口名 Linnya CLI。
 * 名称是调用方自报的，这里不再追加“· CLI”：同一行的“生成于”已经指向那次命令行会话。
 */
export function formatProjectOverviewActor(
  actor: ProjectOverviewActor,
  names: {
    readonly pluginName: string | null;
    readonly agentName: string;
    readonly rootAgentName: string | null;
    readonly externalExecutor: string | null;
  },
  message: WorkspaceMessageResolver,
): string {
  switch (actor) {
    case 'run': return names.agentName;
    case 'subrun': return formatSubrunActorLabel(names.rootAgentName, message);
    case 'user': return message('workspace.projectOverview.actor.user');
    case 'automation': return message('workspace.actor.automation');
    case 'external': return names.externalExecutor ?? message('workspace.projectOverview.actor.external');
    case 'plugin': return names.pluginName ?? message('workspace.projectOverview.actor.plugin');
  }
}

/**
 * “生成于”里显示的对话标题。经命令行新建的工具会话，标题是“调用方 · 时间”
 * （Backend 的 `formatCliToolSessionTitle`），开头的调用方和同一行“来源”是同一个名字；
 * 来源列显示着的时候去掉这一段，只留后面的时间。
 * 只处理经命令行新建的文档：其他对话的标题是用户或 Agent 起的，即使恰好以来源名开头也原样显示。
 * 依赖上面那个标题格式；格式变了这里不再命中，退回显示完整标题。
 */
export function formatProjectOverviewConversationTitle(
  title: string,
  creator: { readonly actor: ProjectOverviewActor | null; readonly sourceText: string },
  sourceShown: boolean,
): string {
  const prefix = `${creator.sourceText} · `;
  if (!sourceShown || creator.actor !== 'external' || !title.startsWith(prefix)) return title;
  return title.slice(prefix.length);
}

export function formatProjectOverviewCharacters(count: number, locale: LinnyaLocale): string {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(count);
}

export function projectOverviewColumnMessageKey(id: ProjectOverviewSortKey): WorkspaceMessageKey {
  switch (id) {
    case 'name': return 'workspace.projectOverview.column.name';
    case 'tags': return 'workspace.projectOverview.column.tags';
    case 'location': return 'workspace.projectOverview.column.location';
    case 'source': return 'workspace.projectOverview.column.source';
    case 'conversation': return 'workspace.projectOverview.column.conversation';
    case 'modified': return 'workspace.projectOverview.column.modified';
    case 'pending': return 'workspace.projectOverview.column.pending';
    case 'type': return 'workspace.projectOverview.column.type';
    case 'created': return 'workspace.projectOverview.column.created';
  }
}

/** 时间和数量默认从大到小，文字默认从小到大。 */
export function defaultProjectOverviewSortDirection(key: ProjectOverviewSortKey): 'asc' | 'desc' {
  return key === 'modified' || key === 'created' || key === 'pending' ? 'desc' : 'asc';
}
