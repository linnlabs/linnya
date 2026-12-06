import { expect, it, vi } from 'vitest';
import type { DocumentBacklinkOccurrences } from '@app/schemas';
import type { BacklinksPanelPort } from '../definitions/backlinksPanel';
import { createBacklinksPanelController } from '../orchestration/createBacklinksPanelController';
import { createBacklinksPanelState } from '../store/backlinksPanelState';

const listed = (sourceTitle: string): DocumentBacklinkOccurrences => ({
  documentCount: 1,
  references: [{
    sourceDocumentId: sourceTitle, sourceTitle, sourceNodeType: 'document', state: 'confirmed', referenceId: 'r', referenceCount: 1,
    blockId: 'b', section: null, context: { before: '', hit: '目标', after: '' }, pendingRemoval: false,
  }],
  mentions: [],
  mentionPhrase: '目标',
  mentionsTruncated: false,
});

it('文档变化时重读，较早发出的读取晚到不覆盖新结果；关闭后晚到的结果与设为引用的回复都不再写入', async () => {
  let changed: () => void = () => undefined;
  const unsubscribed = vi.fn();
  const port: BacklinksPanelPort = {
    list: vi.fn(async () => listed('first')),
    link: vi.fn(async () => ({ status: 'linked' as const })),
    open: vi.fn(async () => undefined),
    subscribe(listener) {
      changed = listener;
      return unsubscribed;
    },
  };
  const store = createBacklinksPanelState();
  const controller = createBacklinksPanelController({ projectId: 'project', documentId: 'target' }, store, port);
  await controller.load();
  expect(store.state.value.references.map(row => row.sourceTitle)).toEqual(['first']);

  let late: (value: DocumentBacklinkOccurrences) => void = () => undefined;
  vi.mocked(port.list).mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  vi.mocked(port.list).mockResolvedValueOnce(listed('second'));
  const old = controller.load();
  changed();
  await vi.waitFor(() => expect(store.state.value.references.map(row => row.sourceTitle)).toEqual(['second']));
  late(listed('stale'));
  await old;
  expect(store.state.value.references.map(row => row.sourceTitle)).toEqual(['second']);

  let reply: (value: { status: 'mention_changed' }) => void = () => undefined;
  vi.mocked(port.link).mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
  const linking = controller.link({ sourceDocumentId: 's', sourceTitle: 's', sourceNodeType: 'document', blockId: 'b', ordinal: 0, section: null, context: { before: '', hit: '目标', after: '' }, linkable: true });
  expect(store.state.value.linking).toBe(true);
  controller.close();
  reply({ status: 'mention_changed' });
  await linking;
  expect(store.state.value).toMatchObject({ phase: 'closed', references: [], linkNotice: null });
  expect(unsubscribed).toHaveBeenCalledOnce();
  expect(port.list).toHaveBeenCalledTimes(3);
});
