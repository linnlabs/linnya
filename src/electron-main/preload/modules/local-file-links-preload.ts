import {
  formatHostFileLocator, LOCAL_FILE_LINK_LIMIT, LOCAL_FILE_LINKS_CHANNEL,
  LocalFileAcquireReplySchema, LocalFileQueryReplySchema, LocalFileOpenReplySchema, LocalFileRevealReplySchema,
  LocalFileAuthorizationReplySchema, LocalFileLinksDialogLocaleSchema,
  type LocalFileFailure, type LocalFileLinksRequest,
} from '@app/schemas';
import type { LocalFileLinksPort } from '@linnya/plugin-host-contract/renderer/localFileLinks';
import type { ZodType } from 'zod';
import { observeUserActions } from './observeUserActions';

function denied(reason: LocalFileFailure['reason']): LocalFileFailure {
  return { ok: false, reason };
}

export function buildLocalFileLinksPreload(
  ipc: { invoke(channel: string, request: LocalFileLinksRequest): Promise<unknown> },
  diskPath: (file: File) => string,
) {
  const consume = observeUserActions('consumeActivation');
  let transfer: DragEvent | ClipboardEvent | undefined;
  window.addEventListener('drop', event => { transfer = event; }, true);
  window.addEventListener('paste', event => { transfer = event; }, true);

  function createLocalFileLinks(admission: string) {
    let active = true;
    const targets = new WeakSet<EventTarget>();
    async function invoke<T>(action: LocalFileLinksRequest['action'], schema: ZodType<T>): Promise<T | LocalFileFailure> {
      if (!active) return denied('permission_denied');
      if (action.operation !== 'query' && action.operation !== 'authorizations'
        && action.operation !== 'transfer' && !consume()) {
        return denied('user_interface_required');
      }
      try {
        const raw = await ipc.invoke(LOCAL_FILE_LINKS_CHANNEL, { admission, action });
        return active ? schema.parse(raw) : denied('permission_denied');
      } catch {
        return denied('unavailable');
      }
    }

    const port: LocalFileLinksPort = {
      pick: input => invoke({ operation: 'pick', input }, LocalFileAcquireReplySchema),
      confirmPaths(input) {
        // 应用切换语言时会同步页面 lang。插件只传路径，不负责选择原生确认框的文案。
        const locale = LocalFileLinksDialogLocaleSchema.safeParse(document.documentElement.lang);
        return invoke({ operation: 'confirm', input, ...(locale.success && { locale: locale.data }) },
          LocalFileAcquireReplySchema);
      },
      queryAuthorizations: input => invoke({ operation: 'authorizations', input }, LocalFileAuthorizationReplySchema),
      query: input => invoke({ operation: 'query', input }, LocalFileQueryReplySchema),
      open: locator => invoke({ operation: 'open', locator }, LocalFileOpenReplySchema),
      reveal: locator => invoke({ operation: 'reveal', locator }, LocalFileRevealReplySchema),
      bindTransferTarget(element) {
        if (active && element instanceof HTMLElement && element.ownerDocument === document) targets.add(element);
        return () => { targets.delete(element); };
      },
      async takeTransfer({ kind }) {
        if (!active) return denied('permission_denied');
        const event = transfer;
        if (!event?.isTrusted || event.eventPhase === Event.NONE || event.type !== kind
          || !event.composedPath().some(element => targets.has(element))) return denied('user_interface_required');
        // DataTransfer 只在事件分发中可读。隔离世界直接读取磁盘 File，不能由页面传入 File 或文本冒认。
        transfer = undefined;
        const files = ('clipboardData' in event ? event.clipboardData : event.dataTransfer)?.files;
        if (!files?.length) return { ok: true, value: { state: 'no_disk_items' } };
        if (files.length > LOCAL_FILE_LINK_LIMIT) return denied('limit_exceeded');
        const locators = Array.from(files, file => {
          try {
            const path = diskPath(file);
            return path ? formatHostFileLocator(path) : null;
          } catch {
            return null;
          }
        });
        if (locators.every(locator => !locator)) return { ok: true, value: { state: 'no_disk_items' } };
        return invoke({ operation: 'transfer', kind, locators }, LocalFileAcquireReplySchema);
      },
    };
    return { port, revoke() { active = false; } };
  }
  return { createLocalFileLinks };
}
