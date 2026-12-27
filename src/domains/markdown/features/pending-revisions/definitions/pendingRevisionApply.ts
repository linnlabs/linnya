import type {
  MarkdownImportResult,
  ProseMirrorJsonNode,
} from '../../normalization/runtime';
import type { PendingRevision } from './pendingRevision';

/** 自动接受时新提议只在内存中存在，不需要伪造数据库行身份或时间戳。 */
export type MarkdownRevisionProposal = Pick<PendingRevision, 'target_block_id' | 'new_markdown' | 'operation' | 'meta_json'>;

export type MarkdownImporter = (markdown: string) => Promise<MarkdownImportResult>;

export type MarkdownRootBlockJson = ProseMirrorJsonNode & {
  readonly type: 'rootBlock';
  readonly attrs: Record<string, unknown>;
};

export interface PreparedPendingReplacement {
  readonly rootBlock: MarkdownRootBlockJson;
}
