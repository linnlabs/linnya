import { describe, expect, it } from 'vitest';
import type { InboxOverviewItem } from '@app/schemas/inbox';
import { INBOX_MESSAGE_CATALOG, INBOX_MESSAGE_FALLBACKS } from '../definitions/inboxMessageCatalog';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import {
  buildInboxConversationSelectOptions,
  formatInboxNotice,
  INBOX_CLEAR_CONVERSATION_VALUE,
  mergeInboxOverviewItems,
  presentInboxDelivery,
  presentInboxDirection,
  presentInboxHandledState,
} from './inboxPresentation';
import { isSafeExternalHttpUrl, normalizeSafeExternalHttpUrl } from './inboxUrl';

const message: InboxMessageResolver = (key, params) =>
  INBOX_MESSAGE_FALLBACKS[key].replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''));

function createOverviewItem(overrides: Partial<InboxOverviewItem> = {}): InboxOverviewItem {
  return {
    id: 'item-1',
    project_id: 'p1',
    source: 'email',
    title: '季度采购报价单',
    direction: 'incoming',
    sender: '张三',
    summary: '附件含最新版本报价',
    received_at: 1_700_000_005_000,
    read_at: null,
    handled_at: null,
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

describe('来件呈现、跨项目分页去重与文案字典', () => {
  it('通知文案仅呈现项目与数量，不包含正文', () => {
    expect(formatInboxNotice({ count: 1 }, '供应链', message)).toBe('「供应链」收到 1 条新来件。');
    expect(formatInboxNotice({ count: 4 }, '供应链', message)).toBe('「供应链」收到 4 条新来件。');
    expect(formatInboxNotice({ count: 1 }, null, message)).toBe('收到 1 条新来件。');
    expect(formatInboxNotice({ count: 2 }, '  ', message)).toBe('收到 2 条新来件。');
  });

  it('状态、发出项“已发送”与送达呈现准确', () => {
    expect(presentInboxDirection('incoming', message)).toEqual({ text: '来件', tone: 'neutral' });
    expect(presentInboxDirection('outgoing', message)).toEqual({ text: '已发送', tone: 'muted' });
    expect(presentInboxHandledState(null, message)).toEqual({ text: '待处理', tone: 'accent' });
    expect(presentInboxHandledState(1_700_000_010_000, message)).toEqual({ text: '已处理', tone: 'muted' });
    expect(presentInboxDelivery('none', message)).toEqual({ text: '未指定', tone: 'muted' });
    expect(presentInboxDelivery('pending', message)).toEqual({ text: '等待送达', tone: 'warning' });
    expect(presentInboxDelivery('delivered', message)).toEqual({ text: '已送达', tone: 'success' });
  });

  it('跨项目分页合并按 (project_id, id) 去重，不同项目同名 id 不互相覆盖', () => {
    const first = createOverviewItem({ project_id: 'p1', id: 'a', title: '旧标题' });
    const otherProjectSameId = createOverviewItem({ project_id: 'p2', id: 'a', title: '项目二同名编号' });
    const updatedFirst = createOverviewItem({ project_id: 'p1', id: 'a', title: '新标题' });
    const third = createOverviewItem({ project_id: 'p1', id: 'c', title: '条目 C' });

    const merged = mergeInboxOverviewItems([first, otherProjectSameId], [updatedFirst, third]);
    expect(merged.map(item => [item.project_id, item.id, item.title])).toEqual([
      ['p1', 'a', '新标题'],
      ['p2', 'a', '项目二同名编号'],
      ['p1', 'c', '条目 C'],
    ]);
  });

  it('构造项目对话选项支持清除项与已删除目标兜底', () => {
    const options = buildInboxConversationSelectOptions({
      conversations: [{ id: 'c1', title: '周报讨论' }],
      selectedConversationId: 'gone-conv',
      allowClear: true,
      clearLabel: '仅收件',
      unavailableLabel: '原对话不可用',
    });
    expect(options).toEqual([
      { value: INBOX_CLEAR_CONVERSATION_VALUE, text: '仅收件' },
      { value: 'gone-conv', text: '原对话不可用', disabled: true },
      { value: 'c1', text: '周报讨论' },
    ]);
  });

  it('中英文来件文案字典键集合完全一致且非空', () => {
    const zh = INBOX_MESSAGE_CATALOG.catalogs['zh-CN'] ?? {};
    const en = INBOX_MESSAGE_CATALOG.catalogs['en-US'] ?? {};
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const key of Object.keys(zh)) {
      expect(zh[key]?.trim().length).toBeGreaterThan(0);
      expect(en[key]?.trim().length).toBeGreaterThan(0);
    }
  });
});
