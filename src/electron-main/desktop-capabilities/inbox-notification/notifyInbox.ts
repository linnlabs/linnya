import { INBOX_NOTIFY, type InboxNotice } from '@app/schemas/inbox';
import { createDesktopNoticeDelivery } from '../desktop-notice/createDesktopNoticeDelivery';

export function createInboxNotifications(onError: (error: unknown) => void) {
  const delivery = createDesktopNoticeDelivery<InboxNotice>({
    channel: INBOX_NOTIFY,
    describe({ count }, chinese) {
      return chinese
        ? { title: '收件箱', body: `收到 ${count} 条新消息` }
        : { title: 'Inbox', body: count === 1 ? '1 new message' : `${count} new messages` };
    },
  });
  const batches = new Map<string, { notice: InboxNotice; timer: NodeJS.Timeout }>();
  return {
    notify(notice: InboxNotice) {
      const id = notice.project_id;
      const batch = batches.get(id);
      if (batch) {
        batch.notice = { project_id: id, count: batch.notice.count + notice.count, item_id: null };
        return;
      }
      // 从首条计时，持续到达的消息也能及时提醒。系统不允许提醒时保留已入箱的记录。
      const timer = setTimeout(() => {
        const current = batches.get(id);
        batches.delete(id);
        if (!current) return;
        try {
          delivery.notify(current.notice);
        } catch (error) {
          onError(error);
        }
      }, 800);
      batches.set(id, { notice, timer });
    },
    dispose() {
      for (const batch of batches.values()) clearTimeout(batch.timer);
      batches.clear();
      delivery.dispose();
    },
  };
}
