import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@app/schemas/inbox';
import { INBOX_MESSAGE_CATALOG, INBOX_MESSAGE_FALLBACKS } from '../definitions/inboxMessageCatalog';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import {
  applyUpdatedInboxCounts,
  applyUpdatedInboxItem,
  buildInboxConversationSelectOptions,
  formatInboxNotice,
  INBOX_CLEAR_CONVERSATION_VALUE,
  mergeInboxPageItems,
  pickSelectedInboxItemId,
  presentInboxDelivery,
  presentInboxDirection,
  presentInboxHandledState,
} from './inboxPresentation';
import { isSafeExternalHttpUrl, normalizeSafeExternalHttpUrl } from './inboxUrl';

const message: InboxMessageResolver = (key, params) =>
  INBOX_MESSAGE_FALLBACKS[key].replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''));

function createItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: 'item-1',
    project_id: 'p1',
    source: 'email',
    account: 'ops@example.com',
    external_id: 'ext-1',
    title: '季度采购报价单',
    direction: 'incoming',
    sender: '张三',
    summary: '附件含最新版本报价',
    url: 'https://example.com/thread/1',
    occurred_at: 1_700_000_000_000,
    received_at: 1_700_000_005_000,
    read_at: null,
    handled_at: null,
    conversation_id: null,
    delivery: 'none',
    ...overrides,
  };
}

describe('收件箱外链安全校验', () => {
  it('仅放行 http 与 https 链接，拒绝危险协议与非法格式', () => {
    expect(isSafeExternalHttpUrl('https://example.com/a?b=1')).toBe(true);
    expect(isSafeExternalHttpUrl('http://localhost:8080/mail/1')).toBe(true);
    expect(normalizeSafeExternalHttpUrl('  https://example.com/item  ')).toBe('https://example.com/item');

    const unsafeUrls = [
      null,
      undefined,
      '',
      '   ',
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'file:///etc/passwd',
      'data:text/html,<h1>x</h1>',
      'mailto:test@example.com',
      '/relative/path',
      'not a url',
    ];
    for (const candidate of unsafeUrls) {
      expect(isSafeExternalHttpUrl(candidate)).toBe(false);
      expect(normalizeSafeExternalHttpUrl(candidate)).toBeNull();
    }
  });
});

describe('收件箱呈现、分页合并与计数推导', () => {
  it('通知文案仅呈现项目与数量，不包含正文', () => {
    expect(formatInboxNotice({ count: 1 }, '供应链', message)).toBe('「供应链」收件箱收到 1 条新来件。');
    expect(formatInboxNotice({ count: 4 }, '供应链', message)).toBe('「供应链」收件箱收到 4 条新来件。');
    expect(formatInboxNotice({ count: 1 }, null, message)).toBe('项目收件箱收到 1 条新来件。');
    expect(formatInboxNotice({ count: 2 }, '  ', message)).toBe('项目收件箱收到 2 条新来件。');
  });

  it('状态与交接呈现准确', () => {
    expect(presentInboxDirection('incoming', message)).toEqual({ text: '来件', tone: 'neutral' });
    expect(presentInboxDirection('outgoing', message)).toEqual({ text: '发件', tone: 'muted' });
    expect(presentInboxHandledState(null, message)).toEqual({ text: '待处理', tone: 'accent' });
    expect(presentInboxHandledState(1_700_000_010_000, message)).toEqual({ text: '已处理', tone: 'muted' });
    expect(presentInboxDelivery('none', message)).toEqual({ text: '未引用', tone: 'muted' });
    expect(presentInboxDelivery('pending', message)).toEqual({ text: '等待对话运行', tone: 'warning' });
    expect(presentInboxDelivery('delivered', message)).toEqual({ text: '引用已送达', tone: 'success' });
  });

  it('分页合并按 id 去重并用新数据替换已有条目', () => {
    const first = createItem({ id: 'a', title: '旧标题' });
    const second = createItem({ id: 'b', title: '条目 B' });
    const updatedFirst = createItem({ id: 'a', title: '新标题' });
    const third = createItem({ id: 'c', title: '条目 C' });

    const merged = mergeInboxPageItems([first, second], [updatedFirst, third]);
    expect(merged.map(item => [item.id, item.title])).toEqual([
      ['a', '新标题'],
      ['b', '条目 B'],
      ['c', '条目 C'],
    ]);
  });

  it('按筛选状态更新列表并在操作后准确调整待处理/未读计数与选中项', () => {
    const itemA = createItem({ id: 'a', read_at: null, handled_at: null });
    const itemB = createItem({ id: 'b', read_at: 100, handled_at: null });
    const handledA = { ...itemA, read_at: 200, handled_at: 200 };

    expect(applyUpdatedInboxItem([itemA, itemB], handledA, 'pending').map(item => item.id)).toEqual(['b']);
    expect(applyUpdatedInboxItem([itemA, itemB], handledA, 'all').find(item => item.id === 'a')?.handled_at).toBe(200);
    expect(applyUpdatedInboxCounts({ pendingCount: 2, unreadCount: 1 }, itemA, handledA)).toEqual({
      pendingCount: 1,
      unreadCount: 0,
    });

    const reopenedA = { ...handledA, handled_at: null };
    expect(applyUpdatedInboxCounts({ pendingCount: 1, unreadCount: 0 }, handledA, reopenedA)).toEqual({
      pendingCount: 2,
      unreadCount: 0,
    });

    expect(pickSelectedInboxItemId([itemB], 'a', null)).toBe('b');
    expect(pickSelectedInboxItemId([itemB], 'a', 'a')).toBe('a');
  });

  it('构造项目对话选项支持清除项与已删除目标兜底', () => {
    const options = buildInboxConversationSelectOptions({
      conversations: [{ id: 'c1', title: '周报讨论' }],
      selectedConversationId: 'gone-conv',
      allowClear: true,
      clearLabel: '不自动送达',
      unavailableLabel: '原对话不可用',
    });
    expect(options).toEqual([
      { value: INBOX_CLEAR_CONVERSATION_VALUE, text: '不自动送达' },
      { value: 'gone-conv', text: '原对话不可用', disabled: true },
      { value: 'c1', text: '周报讨论' },
    ]);
  });

  it('中英文收件箱文案字典键集合完全一致且非空', () => {
    const zh = INBOX_MESSAGE_CATALOG.catalogs['zh-CN'] ?? {};
    const en = INBOX_MESSAGE_CATALOG.catalogs['en-US'] ?? {};
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const key of Object.keys(zh)) {
      expect(zh[key]?.trim().length).toBeGreaterThan(0);
      expect(en[key]?.trim().length).toBeGreaterThan(0);
    }
  });
});
