import * as contract from '@app/schemas/inbox';
import type { ProjectInbox } from '../../../application/inbox';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerInboxRequests(inbox: ProjectInbox, registry: BackendRendererRequestRegistryPort): void {
  registry.handle(contract.INBOX_AUTOMATION, async request =>
    contract.InboxAutomationResponseSchema.parse(inbox.automation(contract.InboxAutomationRequestSchema.parse(request))));
  registry.handle(contract.INBOX_OVERVIEW, async request =>
    contract.InboxOverviewPageSchema.parse(inbox.overview(contract.InboxOverviewRequestSchema.parse(request))));
  registry.handle(contract.INBOX_LIST, async request =>
    contract.InboxPageSchema.parse(inbox.list(contract.InboxListRequestSchema.parse(request))));
  registry.handle(contract.INBOX_UPDATE, async request =>
    contract.InboxItemSchema.parse(inbox.update(contract.InboxUpdateRequestSchema.parse(request))));
  registry.handle(contract.INBOX_CONFIGURE, async request =>
    contract.InboxSettingsSchema.parse(inbox.configure(contract.InboxConfigureRequestSchema.parse(request))));
}
