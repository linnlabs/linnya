import type { SemanticRecord } from '@plugin/backend/semanticRecords';
import type {
  BaseAgentCell,
  BaseAgentRecord,
} from '../../../../shared/features/agentReview/messages';

export type RecordChange = Omit<BaseAgentRecord, 'version' | 'viewed' | 'cells'> & {
  cells: readonly Pick<BaseAgentCell, 'columnId' | 'label' | 'writtenAt'>[];
};

export interface ChangedRecord {
  readonly row: SemanticRecord;
  readonly kind: RecordChange['kind'];
  readonly fields: readonly string[];
}

export interface ReviewWrite {
  readonly id: string;
  created: boolean;
  readonly fields: Set<string>;
}
