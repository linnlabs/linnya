import '../../../shared/testkit/workspaceNotifications';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
// @vitest-environment jsdom
import {
  formatHostFileLocator,
  hostFileLocatorPath,
  type HostFileLocator,
  type JsonValue,
  type LocalFileAcquireReply,
  type LocalFileStatus,
} from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import type { LocalFileLinksPort } from '@plugin/renderer/localFileLinks';
import { createApp, defineComponent, effectScope, h, nextTick, provide, shallowRef, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTableUndoHistory } from '../../grid';
import { fileLinksRuntimeKey } from '../definitions/fileLinks';
import { parseFilesValue } from '../functions/fileLinkValue';
import FileLinksCell from '../ui/FileLinksCell.vue';
import { FILE_LINK_PENDING_BANNER_MIN, useFileLinks } from './useFileLinks';

/**
 * 文件列在一张表里的完整流程，用假的 Host 与内存表：
 * 只查渲染出来的格子、短时间不重复查、切回应用重查；Agent 写的路径显示“待确认”，确认后变成真实状态；
 * 重新选择后整批修复：查到的换、查不到的留着并列出、整批可以撤回。
 * 假 Host 只模拟合同上的行为：没授权的路径查询回 needs_authorization，确认后才去看“磁盘”。
 */

const COLUMN = 'c_file';
const loc = (path: string): HostFileLocator => formatHostFileLocator(path);
const ready: LocalFileStatus = { state: 'ready', kind: 'file', modifiedAtMs: 0, sizeBytes: 1024, openMode: { state: 'direct' } };
const processed = (accepted: readonly HostFileLocator[]): LocalFileAcquireReply => ({
  ok: true,
  value: { state: 'processed', accepted: [...accepted], rejected: [] },
});

/** 假 Host：disk 是“磁盘上有什么”，authorized 是这台电脑上已经确认过的路径。 */
function createFakeHost(disk: ReadonlyMap<HostFileLocator, LocalFileStatus>, authorized: Iterable<HostFileLocator> = []) {
  const granted = new Set(authorized);
  const queries: { readonly locators: readonly HostFileLocator[]; readonly freshness?: 'cached' | 'refresh' }[] = [];
  const confirmations: (readonly HostFileLocator[])[] = [];
  const port: LocalFileLinksPort = {
    pick: vi.fn<LocalFileLinksPort['pick']>(async () => processed([])),
    bindTransferTarget: () => () => undefined,
    takeTransfer: vi.fn<LocalFileLinksPort['takeTransfer']>(async () => processed([])),
    confirmPaths: vi.fn<LocalFileLinksPort['confirmPaths']>(async ({ locators }) => {
      confirmations.push(locators);
      for (const locator of locators) granted.add(locator);
      return processed(locators);
    }),
    queryAuthorizations: vi.fn<LocalFileLinksPort['queryAuthorizations']>(async ({ locators }) => ({
      ok: true as const,
      value: locators.map(locator => (granted.has(locator) ? ('bound' as const) : ('unauthorized' as const))),
    })),
    query: vi.fn<LocalFileLinksPort['query']>(async ({ locators, freshness }) => {
      queries.push({ locators, ...(freshness ? { freshness } : {}) });
      return {
        ok: true as const,
        value: locators.map(
          (locator): LocalFileStatus =>
            granted.has(locator) ? (disk.get(locator) ?? { state: 'missing' }) : { state: 'unreachable', reason: 'needs_authorization' }
        ),
      };
    }),
    open: vi.fn<LocalFileLinksPort['open']>(async () => ({ ok: true as const, value: { state: 'dispatched' as const } })),
    reveal: vi.fn<LocalFileLinksPort['reveal']>(async () => ({ ok: true as const, value: { state: 'dispatched' as const } })),
  };
  return { port, queries, confirmations, granted };
}

/** 内存表：按版本写入；读窗口支持“不为空”筛选和游标翻页，和真实数据源一样一页一页给。 */
function createTable(values: readonly (readonly string[])[]) {
  const rows: { rowId: string; version: number; cells: Record<string, JsonValue> }[] = values.map((paths, index) => ({
    rowId: `r${index}`,
    version: 1,
    cells: { [COLUMN]: paths.length ? { kind: 'files', locators: paths.map(loc) } : null },
  }));
  const write = (rowId: string, expectedVersion: number, value: JsonValue) => {
    const row = rows.find(item => item.rowId === rowId);
    if (!row) return null;
    if (row.version !== expectedVersion) return 'conflict' as const;
    row.version += 1;
    row.cells = { ...row.cells, [COLUMN]: value };
    return row.version;
  };
  const source: BaseRowWindowSource = {
    async readWindow(request) {
      const matching = rows.filter(row => row.cells[COLUMN] !== null);
      const start = request.window.kind === 'range' ? request.window.start : Number(request.window.after);
      const page = matching.slice(start, start + request.window.limit);
      const end = start + page.length;
      return {
        start,
        rows: page.map((row): BaseWindowRow => ({ rowId: row.rowId, version: row.version, cells: { ...row.cells } })),
        nextCursor: end < matching.length ? String(end) : null,
      };
    },
    count: async () => rows.length,
    locate: async () => null,
    subscribe: () => () => undefined,
    async writeCell(request) {
      const version = write(request.rowId, request.expectedVersion, request.value);
      if (typeof version !== 'number') return { ok: false, code: 'version_conflict', message: 'conflict' };
      return { ok: true, result: { rowId: request.rowId, columnId: request.columnId, version } };
    },
  };
  return { rows, source, cell: (index: number) => parseFilesValue(rows[index].cells[COLUMN]).map(hostFileLocatorPath) };
}

const scopes: EffectScope[] = [];
const mounted: { unmount: () => void; host: HTMLElement }[] = [];

function startFileLinks(input: {
  readonly port: LocalFileLinksPort;
  readonly table: ReturnType<typeof createTable>;
  readonly focusTarget?: EventTarget;
  readonly revision?: { value: number };
}) {
  const scope = effectScope();
  scopes.push(scope);
  const revision = shallowRef(0);
  const result = scope.run(() => {
    const undo = useTableUndoHistory({
      containerId: shallowRef('t1'),
      source: shallowRef(input.table.source),
    });
    const controller = useFileLinks({
      port: input.port,
      platform: 'mac',
      translate: () => (key: string) => key,
      table: () => ({ containerId: 't1', source: input.table.source, rows: readRowsByQuery(input.table.source), columns: [{ id: COLUMN, label: '合同文件', type: 'file' }] }),
      recordRevision: () => revision.value,
      recordUndo: cells => undo.recordStep({ kind: 'cellWrites', cells }),
      undoLast: () => undo.undo(),
      focusTarget: input.focusTarget,
    });
    return { controller, undo };
  });
  if (!result) throw new Error('effect scope did not run');
  return { ...result, revision };
}

/** 只把“看得见”的几行渲染成格子，就像网格的虚拟滚动只渲染视口里的行。 */
function mountCells(runtime: ReturnType<typeof useFileLinks>['runtime'], values: () => readonly JsonValue[]) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(
    defineComponent({
      setup() {
        provide(fileLinksRuntimeKey, runtime);
        return () => h('div', values().map((value, index) => h(FileLinksCell, { key: index, value, 'data-row': index })));
      },
    })
  );
  app.mount(host);
  mounted.push({ unmount: () => app.unmount(), host });
  return host;
}

async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await nextTick();
  await vi.advanceTimersByTimeAsync(0);
  await nextTick();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const item of mounted.splice(0)) {
    item.unmount();
    item.host.remove();
  }
  for (const scope of scopes.splice(0)) scope.stop();
  vi.useRealTimers();
});

describe('文件列：状态查询', () => {
  it('只查渲染出来的格子，滚动来回不重复查同一个路径，切回应用时只重查正在显示的', async () => {
    const paths = Array.from({ length: 300 }, (_, index) => [`/Users/me/资料/文件${index}.pdf`]);
    const disk = new Map(paths.map(([path]) => [loc(path), ready] as const));
    const host = createFakeHost(disk, disk.keys());
    const table = createTable(paths);
    const focus = new EventTarget();
    const { controller } = startFileLinks({ port: host.port, table, focusTarget: focus });
    const visible = shallowRef(table.rows.slice(0, 20).map(row => row.cells[COLUMN]));
    const dom = mountCells(controller.runtime, () => visible.value);
    await settle();

    const queried = host.queries.flatMap(query => query.locators);
    expect(queried.map(hostFileLocatorPath)).toEqual(paths.slice(0, 20).map(([path]) => path));
    expect(dom.querySelectorAll('[data-file-link-chip]')).toHaveLength(20);

    // 滚到别处再滚回来：同样 20 个路径还在缓存期里，不再查。
    visible.value = table.rows.slice(100, 110).map(row => row.cells[COLUMN]);
    await settle();
    visible.value = table.rows.slice(0, 20).map(row => row.cells[COLUMN]);
    await settle(5_000);
    expect(host.queries.flatMap(query => query.locators)).toHaveLength(30);

    // 切回应用：只重查正在显示的 20 个，并要求 Host 绕过它自己的短缓存。
    focus.dispatchEvent(new Event('focus'));
    await settle();
    const refreshed = host.queries.slice(-1)[0];
    expect(refreshed.freshness).toBe('refresh');
    expect(refreshed.locators).toHaveLength(20);
  });

  it('改了名的文件下次查询显示“链接已失效”', async () => {
    const path = loc('/Users/me/合同/报价单.pdf');
    const disk = new Map([[path, ready]]);
    const host = createFakeHost(disk, [path]);
    const table = createTable([['/Users/me/合同/报价单.pdf']]);
    const focus = new EventTarget();
    const { controller } = startFileLinks({ port: host.port, table, focusTarget: focus });
    const dom = mountCells(controller.runtime, () => [table.rows[0].cells[COLUMN]]);
    await settle();
    expect(dom.querySelector('.file-link-caption')).toBeNull();

    disk.delete(path);
    focus.dispatchEvent(new Event('focus'));
    await settle();
    expect(dom.querySelector('.file-link-caption')?.textContent).toBe('链接已失效');
  });
});

describe('文件列：待确认', () => {
  it('Agent 写进来的路径只显示“待确认”不去查磁盘；列授权栏确认后变成真实状态，授权栏消失', async () => {
    const written = Array.from({ length: FILE_LINK_PENDING_BANNER_MIN }, (_, index) => [`/Users/me/Agent/报告${index}.pdf`]);
    const disk = new Map(written.map(([path], index) => [loc(path), index === 0 ? ({ state: 'missing' } as const) : ready] as const));
    const host = createFakeHost(disk);
    const table = createTable(written);
    const { controller, revision } = startFileLinks({ port: host.port, table });
    const dom = mountCells(controller.runtime, () => table.rows.map(row => row.cells[COLUMN]));
    revision.value += 1;
    await settle(1_000);

    const captions = [...dom.querySelectorAll('[data-file-link-confirm]')].map(node => node.textContent);
    expect(captions).toEqual(Array(FILE_LINK_PENDING_BANNER_MIN).fill('待确认'));
    expect(controller.runtime.pendingBanner.value).toEqual({ columnId: COLUMN, label: '合同文件', count: FILE_LINK_PENDING_BANNER_MIN });
    expect(controller.runtime.pendingCount(COLUMN)).toBe(FILE_LINK_PENDING_BANNER_MIN);

    // 确认要在点击当时同步交给 Host（系统确认框借这次手势）。
    controller.runtime.confirmColumn(COLUMN);
    expect(host.port.confirmPaths).toHaveBeenCalledTimes(1);
    expect(host.confirmations[0]).toHaveLength(FILE_LINK_PENDING_BANNER_MIN);
    await settle();

    expect(dom.querySelectorAll('[data-file-link-confirm]')).toHaveLength(0);
    expect([...dom.querySelectorAll('.file-link-caption')].map(node => node.textContent)).toEqual(['链接已失效']);
    expect(controller.runtime.pendingBanner.value).toBeNull();
  });

  it('点格子里的“待确认”只确认这一格；关掉授权栏后列菜单仍能确认', async () => {
    const written = Array.from({ length: 6 }, (_, index) => [`/Users/me/导入/${index}.pdf`]);
    const host = createFakeHost(new Map(written.map(([path]) => [loc(path), ready] as const)));
    const table = createTable(written);
    const { controller } = startFileLinks({ port: host.port, table });
    const dom = mountCells(controller.runtime, () => table.rows.slice(0, 1).map(row => row.cells[COLUMN]));
    await settle(1_000);

    dom.querySelector<HTMLElement>('[data-file-link-confirm]')?.click();
    expect(host.confirmations).toEqual([[loc('/Users/me/导入/0.pdf')]]);
    await settle();
    expect(controller.runtime.pendingCount(COLUMN)).toBe(5);

    controller.runtime.dismissPendingBanner(COLUMN);
    expect(controller.runtime.pendingBanner.value).toBeNull();
    expect(controller.runtime.pendingCount(COLUMN)).toBe(5);
  });
});

describe('文件列：整批修复', () => {
  it('重新选择后问要不要整批换：确认后查到的换成新路径，查不到的保持原样并列出，整批能撤回', async () => {
    const oldDir = '/Users/me/项目/合同';
    const newDir = '/Volumes/example/项目/合同';
    const names = ['北辰.pdf', '华东.pdf', '西南.pdf', '东北.pdf'];
    const disk = new Map(names.slice(0, 3).map(name => [loc(`${newDir}/${name}`), ready] as const));
    const host = createFakeHost(disk);
    const table = createTable([...names.map(name => [`${oldDir}/${name}`]), ['/Users/you/无关.pdf']]);
    const { controller } = startFileLinks({ port: host.port, table });

    // 第一行已经在弹出列表里重新选好了（选择框选中的文件 Host 直接授权）。
    table.rows[0].cells[COLUMN] = { kind: 'files', locators: [loc(`${newDir}/北辰.pdf`)] };
    controller.runtime.offerRepair({ columnId: COLUMN, rowId: 'r0', from: loc(`${oldDir}/北辰.pdf`), to: loc(`${newDir}/北辰.pdf`) });
    await settle();
    expect(controller.repairDialog.value).toEqual({ step: 'ask', fromFolder: '/Users/me', toFolder: '/Volumes/example', count: 3 });

    controller.confirmRepair();
    expect(host.confirmations).toEqual([[loc(`${newDir}/华东.pdf`), loc(`${newDir}/西南.pdf`), loc(`${newDir}/东北.pdf`)]]);
    await settle();

    expect(controller.repairDialog.value).toEqual({
      step: 'result',
      replaced: 2,
      notFound: [`${oldDir}/东北.pdf`],
      canUndo: true,
    });
    expect([1, 2, 3, 4].map(table.cell)).toEqual([
      [`${newDir}/华东.pdf`],
      [`${newDir}/西南.pdf`],
      [`${oldDir}/东北.pdf`],
      ['/Users/you/无关.pdf'],
    ]);

    controller.finishRepair(true);
    await settle();
    expect(controller.repairDialog.value).toBeNull();
    expect([1, 2].map(table.cell)).toEqual([[`${oldDir}/华东.pdf`], [`${oldDir}/西南.pdf`]]);
  });

  it('在系统确认框里点了取消：一个都不换', async () => {
    const host = createFakeHost(new Map());
    vi.mocked(host.port.confirmPaths).mockResolvedValueOnce({ ok: true, value: { state: 'canceled' } });
    const table = createTable([['/Users/me/项目/合同/a.pdf'], ['/Users/me/项目/合同/b.pdf']]);
    const { controller } = startFileLinks({ port: host.port, table });
    controller.runtime.offerRepair({
      columnId: COLUMN,
      rowId: 'r0',
      from: loc('/Users/me/项目/合同/a.pdf'),
      to: loc('/Volumes/example/项目/合同/a.pdf'),
    });
    await settle();
    controller.confirmRepair();
    await settle();
    expect(controller.repairDialog.value).toBeNull();
    expect(table.cell(1)).toEqual(['/Users/me/项目/合同/b.pdf']);
    expect(host.port.query).not.toHaveBeenCalled();
  });
});
