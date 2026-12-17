import type { UseHistoryTimeResult } from '@app/localization';
import type { WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';
import type {
  ProjectOverviewColumnId,
  ProjectOverviewPresentation,
  ProjectOverviewRootAgent,
  ProjectOverviewRow,
} from '../definitions/projectOverview';
import { formatProjectOverviewActor, formatProjectOverviewConversationTitle } from '../functions/projectOverviewPresentation';

/** 文件页一行里各列显示的文字。表格单元格、按来源排序和看板卡片的“最近修改”共用这一份，避免各写各的。 */
export interface ProjectOverviewRowPresentation {
  readonly typeLabel: (nodeType: string) => string;
  readonly timeText: (timestamp: number) => string;
  readonly creatorActorText: (row: ProjectOverviewRow) => string;
  readonly modifiedActorText: (row: ProjectOverviewRow) => string;
  /** 读屏与排序用的完整对话标题。 */
  readonly conversationTitle: (row: ProjectOverviewRow) => string;
  /** 单元格里显示的标题：与“来源”重复的调用方名称不再写一遍。 */
  readonly conversationText: (row: ProjectOverviewRow) => string;
  readonly pendingText: (row: ProjectOverviewRow) => string;
  readonly cellText: (id: ProjectOverviewColumnId, row: ProjectOverviewRow) => string;
  /** 最近修改单元格的完整文字：先时间，后修改人；悬停提示用。 */
  readonly modifiedText: (row: ProjectOverviewRow) => string;
  /** 看板卡片上的“最近修改”：与表格同序，先时间，后修改人。 */
  readonly boardWhenText: (row: ProjectOverviewRow) => string;
}

export function useProjectOverviewRowPresentation(input: {
  readonly presentation: () => ProjectOverviewPresentation;
  /** “来源”列是否显示着：显示时“生成于”去掉与来源重复的调用方。 */
  readonly sourceColumnShown: () => boolean;
  readonly historyTime: UseHistoryTimeResult['historyTime'];
  readonly workspaceMessage: WorkspaceMessageResolver;
}): ProjectOverviewRowPresentation {
  const { workspaceMessage } = input;

  const typeLabel = (nodeType: string): string => input.presentation().documentType(nodeType).label;
  const timeText = (timestamp: number): string => input.historyTime(timestamp);

  function actorText(
    actor: ProjectOverviewRow['creatorActor'],
    pluginId: string | null,
    agentId: string | null,
    rootAgent: ProjectOverviewRootAgent | null,
    externalExecutor: string | null,
  ): string {
    if (actor === null) return '';
    const presentation = input.presentation();
    return formatProjectOverviewActor(actor, {
      pluginName: pluginId ? presentation.pluginName(pluginId) : null,
      agentName: presentation.agentName(agentId),
      rootAgentName: rootAgent ? presentation.agentName(rootAgent.agentId) : null,
      externalExecutor,
    }, workspaceMessage);
  }

  function creatorActorText(row: ProjectOverviewRow): string {
    return actorText(
      row.creatorActor, row.creatorPluginId, row.creatorAgentId, row.creatorRootAgent, row.creatorExternalExecutor,
    );
  }

  function modifiedActorText(row: ProjectOverviewRow): string {
    return actorText(
      row.lastModifiedActor, row.lastModifiedPluginId, row.lastModifiedAgentId, row.lastModifiedRootAgent,
      row.lastModifiedExternalExecutor,
    );
  }

  function conversationTitle(row: ProjectOverviewRow): string {
    return row.conversationTitle?.trim() || workspaceMessage('workspace.projectOverview.untitledConversation');
  }

  function conversationText(row: ProjectOverviewRow): string {
    return formatProjectOverviewConversationTitle(
      conversationTitle(row),
      { actor: row.creatorActor, sourceText: creatorActorText(row) },
      input.sourceColumnShown(),
    );
  }

  function pendingText(row: ProjectOverviewRow): string {
    const count = row.pendingRevisionCount ?? 0;
    return count > 0 ? workspaceMessage('workspace.projectOverview.pending.revisions', { count }) : '';
  }

  function cellText(id: ProjectOverviewColumnId, row: ProjectOverviewRow): string {
    switch (id) {
      case 'tags':
        return row.tags.map(tag => tag.name).join('、');
      case 'location':
        return row.location.length > 0 ? row.location.join(' / ') : workspaceMessage('workspace.projectOverview.location.root');
      case 'source':
        return creatorActorText(row);
      case 'type':
        return typeLabel(row.nodeType);
      case 'created':
        return timeText(row.createdAt);
      case 'conversation':
        return conversationText(row);
      case 'modified':
        return timeText(row.lastModifiedAt);
      case 'pending':
        return pendingText(row);
    }
  }

  function modifiedText(row: ProjectOverviewRow): string {
    const actor = modifiedActorText(row);
    const time = timeText(row.lastModifiedAt);
    return actor ? `${time} ${actor}` : time;
  }

  function boardWhenText(row: ProjectOverviewRow): string {
    const actor = modifiedActorText(row);
    const time = timeText(row.lastModifiedAt);
    return actor ? `${time} · ${actor}` : time;
  }

  return {
    typeLabel,
    timeText,
    creatorActorText,
    modifiedActorText,
    conversationTitle,
    conversationText,
    pendingText,
    cellText,
    modifiedText,
    boardWhenText,
  };
}
