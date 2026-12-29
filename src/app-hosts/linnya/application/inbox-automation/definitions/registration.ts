import type { DataEntryRequest, DataEntryResult } from '@app/schemas';
import type { InboxItem, InboxRule, InboxRuleSpec, InboxWork, InboxAutomationRequest, InboxAutomationResponse } from '@app/schemas/inbox';

export type Receiver = (input: DataEntryRequest, scope: { projectId: string; signal: AbortSignal }) => DataEntryResult;
export interface StoredRule { rule: InboxRule; binding: string | null }
export type Listing = Extract<InboxAutomationRequest, { action: 'list' }>;
export interface RegistrationStore {
  enqueue(project: string, id: string, source: string, account: string): number;
  list(input: Listing): InboxAutomationResponse;
  rule(project: string, id: string): StoredRule | undefined;
  create(project: string, spec: InboxRuleSpec): InboxRule;
  duplicate(rule: InboxRule, binding: string): boolean;
  change(rule: InboxRule, state: InboxRule['state'], binding: string | null): InboxRule;
  job(project: string, id: string): InboxWork | undefined;
  claim(): InboxWork | undefined;
  interrupted(): InboxWork[];
  save(job: InboxWork, state: InboxWork['state'], result: DataEntryResult | null, reason: string | null): InboxWork;
}
export interface Originals {
  settings(project: string): { conversation_id: string | null };
  canDeliver(project: string, conversation: string): boolean;
  item(project: string, id: string): InboxItem | undefined;
  projectAvailable(id: string): boolean;
  write<T>(operation: () => T): T;
}
