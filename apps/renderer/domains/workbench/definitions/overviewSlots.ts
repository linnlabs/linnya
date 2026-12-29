import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { OverviewNeedItem } from './overviewProjection';

/** 总览只传数据和完成回调。具体交互界面由应用层按所属域装配。 */
export interface OverviewNeedSlots {
  decision?: (props: { card: PendingDecision; onAnswered: () => void }) => unknown;
  question?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  approval?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  incomingDetail?: (props: {
    projectId: string;
    itemId: string;
    projectName: string | null;
    projectVisible: boolean;
    onHandled: () => void;
    onClose: () => void;
  }) => unknown;
  preview?: (props: {
    projectId: string;
    documentId: string;
    title: string;
    documentType: string;
  }) => unknown;
}
