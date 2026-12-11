import { expect, it, vi } from 'vitest';

it.each(['dictionary first', 'renderer first'])(
  'initializes both board catalogs with %s',
  async order => {
    vi.resetModules();
    if (order === 'dictionary first') await import('../board/definitions/boardMessages');
    await import('../../index');
    const { baseMessages } = await import('./messages');
    expect(baseMessages.catalogs['zh-CN']?.['base.board.aria']).toBe('看板视图');
    expect(baseMessages.catalogs['en-US']?.['base.board.aria']).toBe('Board view');
  },
  20_000
);
