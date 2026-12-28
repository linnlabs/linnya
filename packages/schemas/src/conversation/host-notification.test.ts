import { expect, it } from 'vitest';
import {
  HostNotificationAttrsSchema, OPENING_NOTIFICATION_METADATA_KEY, projectHostNotificationPayload,
} from './host-notification';

const origin = 'fixture';
const summary = { key: 'fixture.changed', params: { title: { key: 'fixture.untitled' }, count: 2 } };

it('系统通知只接受可在展示时解析的摘要，不能缺省、夹带原文或嵌套参数', () => {
  for (const attrs of [
    { origin },
    { origin, summary, content: '指令' },
    { origin, summary: { ...summary, key: ' ' } },
    { origin, summary: { ...summary, fallback: '已翻译' } },
    { origin, summary: { ...summary, params: { title: summary } } },
  ]) {
    expect(HostNotificationAttrsSchema.safeParse(attrs).success).toBe(false);
  }
});

it('投影只带展示摘要，缺少摘要的事件不能成为时间线消息', () => {
  const event = { source: 'host', delivery: 'run_start', fence_kind: 'host-notification' };
  expect(projectHostNotificationPayload({ ...event, id: 'n1', attrs: { origin, summary } })).toEqual({ ...event, summary });
  expect(() => projectHostNotificationPayload({ ...event, id: 'n1', attrs: { origin } })).toThrow();
});

it('同一次运行送达多条提醒时，只有绑定指向的那一条开启新一轮', () => {
  const event = {
    source: 'host', delivery: 'run_start', fence_kind: 'host-notification', attrs: { origin, summary },
    metadata: { [OPENING_NOTIFICATION_METADATA_KEY]: 'opener' },
  };
  expect(projectHostNotificationPayload({ ...event, id: 'opener' }).opens_turn).toBe(true);
  expect(projectHostNotificationPayload({ ...event, id: 'alongside' }).opens_turn).toBeUndefined();
});
