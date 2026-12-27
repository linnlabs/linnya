import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { reportDirectCellWrite } from '../../../shared/orchestration/reportDirectCellWrite';
import {
  LOCAL_FILE_AUTHORIZATION_LIMIT,
  LOCAL_FILE_LINK_LIMIT,
  hostFileLocatorPath,
  type HostFileLocator,
  type LocalFileStatus,
} from '@app/schemas';
import { useTimer } from '@linnya/renderer-ui';
import type { LocalFileLinksPort } from '@plugin/renderer/localFileLinks';
import { computed, onScopeDispose, reactive, shallowRef, watch } from 'vue';
import type { BaseColumnTypeId } from '../../../../shared/definitions/columnTypes';
import type { BaseRowWindowSource } from '../../../../shared/definitions/rowWindow';
import type { BaseQueryRowReader } from '../../grid/definitions/gridTypes';
import type { GridTranslateFn } from '../../grid/messages';
import { formatGridWriteFailure } from '../../grid/functions/writeFailures';
import type {
  FileLinkCellTarget,
  FileLinkDisplayStatus,
  FileLinkNotice,
  FileLinkOpenNotice,
  FileLinkPendingBanner,
  FileLinkPendingColumn,
  FileLinkRepairDialog,
  FileLinkUndoCell,
  FileLinksRuntime,
  FileManagerPlatform,
} from '../definitions/fileLinks';
import { presentFileLink } from '../functions/fileLinkPresentation';
import {
  applyRepair,
  inferRelocation,
  planRepair,
  type FileLinkCellValue,
  type FileLinkRepairPlan,
  type FileLinkRepairWrite,
} from '../functions/fileLinkRepair';
import { failureNotice, readAcquireReply, readOpenReply, readRevealReply, type OpenOutcome } from '../functions/fileLinkReplies';
import {
  FILE_LINK_TRANSIENT_TTL_MS,
  isTransientStatus,
  queryFreshness,
  type FileLinkStatusEntry,
} from '../functions/fileLinkStatusCache';
import { createFileLinkText } from '../functions/fileLinkText';
import { buildFilesValue, parseFilesValue } from '../functions/fileLinkValue';

/** 一列至少有这么多链接等确认，才在表格上方显示列授权栏；少量的只在格子里写“等你确认”。 */
export const FILE_LINK_PENDING_BANNER_MIN = 5;
/** 列扫描每页行数，和网格批量写入的上限一致。 */
const SCAN_PAGE_ROWS = 500;
/** Host 查询排满时隔一会儿再送。 */
const BUSY_RETRY_MS = 1_000;
/** 记录频繁提交（Agent 连续写入）时合并成一次统计。 */
const PENDING_SCAN_DEBOUNCE_MS = 800;

const CHECKING: FileLinkDisplayStatus = { state: 'checking' };

export interface FileLinksTableSource {
  readonly containerId: string;
  /** 写入走表格的数据源（单格写入、批量写入）。 */
  readonly source: Pick<BaseRowWindowSource, 'writeCell' | 'operations'>;
  /** 读按给定查询：统计和整批修复都要看整列，不受当前视图筛选影响，也不占网格的窗口缓存。 */
  readonly rows: BaseQueryRowReader;
  readonly columns: readonly { readonly id: string; readonly label: string; readonly type: BaseColumnTypeId }[];
}

export interface UseFileLinksOptions {
  readonly port: LocalFileLinksPort | undefined;
  readonly platform: FileManagerPlatform;
  readonly translate: () => GridTranslateFn;
  readonly table: () => FileLinksTableSource | undefined;
  /** 记录有提交（包括 Agent 和导入）时会变的值，用来重新统计等你确认的链接。 */
  readonly recordRevision: () => unknown;
  readonly recordUndo: (cells: readonly FileLinkUndoCell[]) => void;
  readonly undoLast: () => Promise<unknown>;
  readonly now?: () => number;
  /** 切回应用时重查；测试里可以换成假的事件源。 */
  readonly focusTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

interface PendingRepair {
  readonly columnId: string;
  readonly plan: FileLinkRepairPlan;
}

/**
 * 表格级的文件链接编排：状态按需批量查询、等你确认的统计与确认、打开与定位的回执、整批修复。
 * 规则都在 functions/ 里，这里只决定先后顺序和什么时候调用 Host。
 */
export function useFileLinks(options: UseFileLinksOptions) {
  const port = options.port;
  const now = options.now ?? Date.now;
  const text = () => createFileLinkText(options.translate(), options.platform);

  // ---------- 状态：只查渲染到的格子 ----------
  // 用 reactive 而不是 shallowReactive：打包后插件只能拿到 Host 开放的 Vue 导出（pluginProtocol 白名单），
  // 里面没有 shallowReactive。reactive 的 Map 同样按键追踪，格子只在自己的状态变了才重绘；
  // 条目每次整体替换、从不就地修改，深层代理不带来额外行为。
  const entries = reactive(new Map<HostFileLocator, FileLinkStatusEntry>());
  const epoch = shallowRef(0);
  const queued = new Map<HostFileLocator, 'cached' | 'refresh'>();
  const inFlight = new Set<HostFileLocator>();
  const flushTimer = useTimer();
  const expiryTimer = useTimer();
  const scanTimer = useTimer();
  let running = false;
  let disposed = false;

  function enqueue(locator: HostFileLocator, freshness: 'cached' | 'refresh'): void {
    if (inFlight.has(locator) || queued.get(locator) === 'refresh') return;
    queued.set(locator, freshness);
    scheduleFlush(0);
  }

  function scheduleFlush(delay: number): void {
    if (running) return;
    flushTimer.startIfIdle(() => void flush(), delay);
  }

  function store(locator: HostFileLocator, status: LocalFileStatus): void {
    entries.set(locator, { status, checkedAt: now(), epoch: epoch.value });
  }

  /**
   * “暂时”类状态（连不上、读不到、磁盘没接）过一会儿把缓存标成过期：
   * 格子读的缓存变了才会重绘，只有还在显示的格子会因此再查，滚走的不会。
   */
  function expireTransient(): void {
    const current = now();
    let waiting = false;
    for (const [locator, entry] of entries) {
      if (!isTransientStatus(entry.status) || !Number.isFinite(entry.checkedAt)) continue;
      if (current - entry.checkedAt >= FILE_LINK_TRANSIENT_TTL_MS) {
        entries.set(locator, { ...entry, checkedAt: Number.NEGATIVE_INFINITY });
      } else waiting = true;
    }
    if (waiting) expiryTimer.startIfIdle(expireTransient, FILE_LINK_TRANSIENT_TTL_MS);
  }

  async function flush(): Promise<void> {
    if (!port || running || queued.size === 0 || disposed) return;
    running = true;
    // 切回应用的重查优先：一批只能用一种新鲜度。
    const freshness = [...queued.values()].includes('refresh') ? 'refresh' : 'cached';
    const batch: HostFileLocator[] = [];
    for (const [locator, wanted] of queued) {
      if (wanted !== freshness) continue;
      batch.push(locator);
      if (batch.length === LOCAL_FILE_LINK_LIMIT) break;
    }
    for (const locator of batch) {
      queued.delete(locator);
      inFlight.add(locator);
    }
    let retryDelay = 0;
    try {
      const reply = await port.query(freshness === 'refresh' ? { locators: batch, freshness } : { locators: batch });
      if (reply.ok) {
        reply.value.forEach((status, index) => store(batch[index], status));
        if (reply.value.some(isTransientStatus)) expiryTimer.startIfIdle(expireTransient, FILE_LINK_TRANSIENT_TTL_MS);
      } else if (reply.reason === 'busy') {
        // Host 的探测队列排满了：这一批原样放回，稍后再送，不丢。
        for (const locator of batch) if (!queued.has(locator)) queued.set(locator, freshness);
        retryDelay = BUSY_RETRY_MS;
      } else {
        // 能力不可用这类失败重试也没用；保持“还没查”，格子只显示文件名，下次重绘时再试。
        console.warn('[base:file-links] 查询文件状态失败', { reason: reply.reason, count: batch.length });
      }
    } catch (error) {
      console.warn('[base:file-links] 查询文件状态异常', { count: batch.length, error });
    } finally {
      for (const locator of batch) inFlight.delete(locator);
      running = false;
      if (queued.size > 0) scheduleFlush(retryDelay);
    }
  }

  function statusOf(locator: HostFileLocator): FileLinkDisplayStatus {
    if (!port) return CHECKING;
    const currentEpoch = epoch.value;
    const entry = entries.get(locator);
    const freshness = queryFreshness(entry, now(), currentEpoch);
    if (freshness) enqueue(locator, freshness);
    return entry?.status ?? CHECKING;
  }

  /** 刚选的、刚确认的、手动“再查一次”的：绕过 Host 的短缓存立刻查，旧状态先留着不闪。 */
  function refreshNow(locators: readonly HostFileLocator[]): void {
    for (const locator of locators) {
      const entry = entries.get(locator);
      if (entry) entries.set(locator, { ...entry, epoch: -1 });
      enqueue(locator, 'refresh');
    }
  }

  function onFocus(): void {
    epoch.value += 1;
  }
  const focusTarget = options.focusTarget ?? (typeof window === 'undefined' ? undefined : window);
  focusTarget?.addEventListener('focus', onFocus);

  // ---------- 提示 ----------
  const openNotice = shallowRef<FileLinkOpenNotice | null>(null);
  function showNotice(next: FileLinkNotice): void {
    showWorkspaceNotification(next.text, next.isError ? 'error' : 'info');
  }

  function describeOutcome(locator: HostFileLocator, outcome: OpenOutcome, anchorEl: HTMLElement | null, canReveal: boolean): void {
    if (outcome.kind === 'done') return;
    if (outcome.kind === 'notice') {
      showNotice(outcome.notice);
      return;
    }
    if (outcome.kind === 'status') {
      store(locator, outcome.status);
      const item = presentFileLink(locator, outcome.status, text(), options.platform);
      if (item.caption) showNotice({ text: item.hint ? `${item.caption} · ${item.hint}` : item.caption, isError: true });
      return;
    }
    if (anchorEl?.isConnected) {
      openNotice.value = { locator, anchorEl, title: outcome.title, body: outcome.body, canReveal };
    } else {
      showNotice({ text: `${outcome.title} · ${outcome.body}`, isError: false });
    }
  }

  function open(locator: HostFileLocator, anchorEl: HTMLElement | null): void {
    if (!port) return;
    openNotice.value = null;
    // 同步发出：Host 只在这次点击的处理期间认手势。
    const request = port.open(locator);
    void request.then(
      reply => describeOutcome(locator, readOpenReply(reply, locator, text()), anchorEl, true),
      () => showNotice(failureNotice('failed', text()))
    );
  }

  function reveal(locator: HostFileLocator): void {
    if (!port) return;
    openNotice.value = null;
    const request = port.reveal(locator);
    void request.then(
      reply => describeOutcome(locator, readRevealReply(reply, locator, text()), null, false),
      () => showNotice(failureNotice('failed', text()))
    );
  }

  function copyPath(locator: HostFileLocator): void {
    void navigator.clipboard.writeText(hostFileLocatorPath(locator));
  }

  // ---------- 等你确认 ----------
  const pendingByColumn = shallowRef<ReadonlyMap<string, FileLinkPendingColumn>>(new Map());
  const dismissed = shallowRef<ReadonlySet<string>>(new Set());
  let scanToken = 0;

  async function readColumnCells(table: FileLinksTableSource, columnId: string): Promise<FileLinkCellValue[]> {
    const cells: FileLinkCellValue[] = [];
    const base = {
      containerId: table.containerId,
      filter: { kind: 'all' as const, terms: [{ fieldId: columnId, kind: 'not_empty' as const }] },
      sorts: [],
      columnIds: [columnId],
    };
    let cursor: string | null = null;
    do {
      const page = await table.rows.readWindow({
        ...base,
        window: cursor === null ? { kind: 'range', start: 0, limit: SCAN_PAGE_ROWS } : { kind: 'cursor', after: cursor, limit: SCAN_PAGE_ROWS },
      });
      for (const row of page.rows) {
        const locators = parseFilesValue(row.cells[columnId]);
        if (locators.length > 0) cells.push({ rowId: row.rowId, version: row.version, locators });
      }
      cursor = page.nextCursor;
    } while (cursor !== null);
    return cells;
  }

  /**
   * 统计每个文件列里没授权的链接。只读 Host 的本机授权记录，不碰磁盘；地址留着，
   * 用户点“确认…”时在同一次点击里交给 Host 弹系统确认框。
   */
  async function scanPending(): Promise<void> {
    const token = ++scanToken;
    const table = options.table();
    if (!port || !table) {
      pendingByColumn.value = new Map();
      return;
    }
    const next = new Map<string, FileLinkPendingColumn>();
    try {
      for (const column of table.columns) {
        if (column.type !== 'file') continue;
        const cells = await readColumnCells(table, column.id);
        if (token !== scanToken) return;
        const unique = [...new Set(cells.flatMap(cell => cell.locators))];
        const unauthorized: HostFileLocator[] = [];
        for (let start = 0; start < unique.length; start += LOCAL_FILE_AUTHORIZATION_LIMIT) {
          const chunk = unique.slice(start, start + LOCAL_FILE_AUTHORIZATION_LIMIT);
          const reply = await port.queryAuthorizations({ locators: chunk });
          if (token !== scanToken) return;
          if (!reply.ok) {
            console.warn('[base:file-links] 读取本机授权失败', { reason: reply.reason, column: column.id });
            return;
          }
          reply.value.forEach((authorization, index) => {
            if (authorization === 'unauthorized') unauthorized.push(chunk[index]);
          });
        }
        if (unauthorized.length > 0) next.set(column.id, { columnId: column.id, label: column.label, locators: unauthorized });
      }
    } catch (error) {
      console.warn('[base:file-links] 统计等你确认的链接失败', { containerId: table.containerId, error });
      return;
    }
    if (token === scanToken) pendingByColumn.value = next;
  }

  function scheduleScan(delay: number): void {
    scanTimer.start(() => void scanPending(), delay);
  }

  const fileColumnKey = computed(() => {
    const table = options.table();
    if (!table) return '';
    const ids = table.columns.filter(column => column.type === 'file').map(column => `${column.id}:${column.label}`);
    return ids.length ? JSON.stringify([table.containerId, ids]) : '';
  });
  watch(fileColumnKey, key => {
    if (key) scheduleScan(0);
    else {
      scanToken += 1;
      pendingByColumn.value = new Map();
    }
  }, { immediate: true });
  watch(options.recordRevision, () => {
    if (fileColumnKey.value) scheduleScan(PENDING_SCAN_DEBOUNCE_MS);
  });

  const pendingBanner = computed<FileLinkPendingBanner | null>(() => {
    const containerId = options.table()?.containerId ?? '';
    for (const pending of pendingByColumn.value.values()) {
      if (pending.locators.length < FILE_LINK_PENDING_BANNER_MIN) continue;
      if (dismissed.value.has(`${containerId}:${pending.columnId}`)) continue;
      return { columnId: pending.columnId, label: pending.label, count: pending.locators.length };
    }
    return null;
  });

  /** 关掉授权栏只在这次打开期间有效；列菜单里的“确认这一列的链接…”一直在。 */
  function dismissPendingBanner(columnId: string): void {
    const containerId = options.table()?.containerId ?? '';
    dismissed.value = new Set([...dismissed.value, `${containerId}:${columnId}`]);
  }

  function confirm(locators: readonly HostFileLocator[]): void {
    if (!port || locators.length === 0) return;
    // Host 一次最多收 10,000 个；更多的在下一次点击时接着确认（统计会剩下没确认的）。
    const chunk = [...new Set(locators)].slice(0, LOCAL_FILE_AUTHORIZATION_LIMIT);
    const request = port.confirmPaths({ locators: chunk });
    void request.then(
      reply => {
        if (!reply.ok) {
          showNotice(failureNotice(reply.reason, text()));
          return;
        }
        if (reply.value.state !== 'processed') return;
        refreshNow(chunk);
        scheduleScan(0);
      },
      () => showNotice(failureNotice('failed', text()))
    );
  }

  function confirmColumn(columnId: string): void {
    const pending = pendingByColumn.value.get(columnId);
    if (pending) confirm(pending.locators);
  }

  function pendingCount(columnId: string): number {
    return pendingByColumn.value.get(columnId)?.locators.length ?? 0;
  }

  // ---------- 选择、拖入、粘贴 ----------
  function acquired(request: ReturnType<LocalFileLinksPort['pick']>, fromWorkspaceTree: boolean): Promise<readonly HostFileLocator[]> {
    return request.then(
      reply => {
        const result = readAcquireReply(reply, text(), { fromWorkspaceTree });
        if (result.notice) showNotice(result.notice);
        refreshNow(result.locators);
        return result.locators;
      },
      () => {
        showNotice(failureNotice('failed', text()));
        return [];
      }
    );
  }

  function pick(kind: 'file' | 'directory', selection: 'single' | 'multiple'): Promise<readonly HostFileLocator[]> {
    if (!port) return Promise.resolve([]);
    return acquired(port.pick({ kind, selection }), false);
  }

  function takeTransfer(
    kind: 'drop' | 'paste',
    transferOptions: { readonly fromWorkspaceTree?: boolean } = {}
  ): Promise<readonly HostFileLocator[]> {
    if (!port) return Promise.resolve([]);
    return acquired(port.takeTransfer({ kind }), transferOptions.fromWorkspaceTree ?? false);
  }

  // ---------- 写回 ----------
  async function writeCell(target: FileLinkCellTarget, locators: readonly HostFileLocator[]): Promise<boolean> {
    const table = options.table();
    if (!table) return false;
    const report = (error: string | null) => reportDirectCellWrite(table.containerId, target.rowId, target.columnId, error);
    const value = buildFilesValue(locators);
    const beforeValue = buildFilesValue(target.locators);
    try {
      const receipt = await table.source.writeCell({
        containerId: table.containerId,
        rowId: target.rowId,
        columnId: target.columnId,
        expectedVersion: target.version,
        value,
        expectedValue: beforeValue,
      });
      if (!receipt.ok) {
        report(formatGridWriteFailure(options.translate(), receipt));
        return false;
      }
      report(null);
      options.recordUndo([
        {
          rowId: target.rowId,
          columnId: target.columnId,
          beforeValue,
          afterValue: value,
          baseVersion: receipt.result.version - 1,
          version: receipt.result.version,
        },
      ]);
      return true;
    } catch (error) {
      console.warn('[base:file-links] 写回文件列失败', { rowId: target.rowId, columnId: target.columnId, error });
      report(failureNotice('failed', text()).text);
      return false;
    }
  }

  // ---------- 整批修复 ----------
  const repairDialog = shallowRef<FileLinkRepairDialog | null>(null);
  let pendingRepair: PendingRepair | null = null;

  function offerRepair(request: Parameters<FileLinksRuntime['offerRepair']>[0]): void {
    const { columnId, rowId } = request;
    const relocation = inferRelocation(request.from, request.to);
    const table = options.table();
    if (!relocation || !table) return;
    void readColumnCells(table, columnId).then(
      cells => {
        const plan = planRepair(cells.filter(cell => cell.rowId !== rowId), relocation);
        if (!plan || disposed) return;
        pendingRepair = { columnId, plan };
        repairDialog.value = {
          step: 'ask',
          fromFolder: hostFileLocatorPath(relocation.fromPrefix),
          toFolder: hostFileLocatorPath(relocation.toPrefix),
          count: plan.linkCount,
        };
      },
      error => console.warn('[base:file-links] 读取整列链接失败', { columnId, error })
    );
  }

  async function writeRepair(
    table: FileLinksTableSource,
    columnId: string,
    writes: readonly FileLinkRepairWrite[]
  ): Promise<{ readonly cells: readonly FileLinkUndoCell[]; readonly failed: number; readonly replaced: number }> {
    const cells: FileLinkUndoCell[] = [];
    let failed = 0;
    let replaced = 0;
    const writeCells = table.source.operations?.writeCells;
    for (let start = 0; start < writes.length; start += SCAN_PAGE_ROWS) {
      const chunk = writes.slice(start, start + SCAN_PAGE_ROWS);
      if (writeCells) {
        // 一批最多 500 行原子写入：同一批里有人刚改过的行时整批不写，计入“没换成”。
        const receipt = await writeCells({
          containerId: table.containerId,
          cells: chunk.map(write => ({
            rowId: write.rowId,
            columnId,
            expectedVersion: write.version,
            value: buildFilesValue(write.after),
          })),
        });
        if (!receipt.ok) {
          failed += chunk.length;
          continue;
        }
        receipt.result.forEach((result, index) => {
          const write = chunk[index];
          replaced += write.replaced;
          cells.push({
            rowId: write.rowId,
            columnId,
            beforeValue: buildFilesValue(write.before),
            afterValue: buildFilesValue(write.after),
            baseVersion: write.version,
            version: result.version,
          });
        });
        continue;
      }
      for (const write of chunk) {
        const receipt = await table.source.writeCell({
          containerId: table.containerId,
          rowId: write.rowId,
          columnId,
          expectedVersion: write.version,
          value: buildFilesValue(write.after),
        });
        if (!receipt.ok) {
          failed += 1;
          continue;
        }
        replaced += write.replaced;
        cells.push({
          rowId: write.rowId,
          columnId,
          beforeValue: buildFilesValue(write.before),
          afterValue: buildFilesValue(write.after),
          baseVersion: write.version,
          version: receipt.result.version,
        });
      }
    }
    return { cells, failed, replaced };
  }

  async function completeRepair(state: PendingRepair, targets: readonly HostFileLocator[]): Promise<void> {
    if (!port) return;
    const table = options.table();
    if (!table) return;
    // 确认后只查新位置上的这些文件：查到的（包括没有读权限但文件在的）才换。
    const found = new Set<HostFileLocator>();
    for (let start = 0; start < targets.length; start += LOCAL_FILE_LINK_LIMIT) {
      const chunk = targets.slice(start, start + LOCAL_FILE_LINK_LIMIT);
      const reply = await port.query({ locators: chunk, freshness: 'refresh' });
      if (!reply.ok) {
        showNotice(failureNotice(reply.reason, text()));
        return;
      }
      reply.value.forEach((status, index) => {
        store(chunk[index], status);
        if (status.state === 'ready' || status.state === 'access_denied') found.add(chunk[index]);
      });
    }
    const { writes, notFound } = applyRepair(state.plan, found);
    const written = await writeRepair(table, state.columnId, writes);
    if (written.cells.length > 0) options.recordUndo(written.cells);
    if (written.failed > 0) showNotice({ text: text()('base.file.repair.writeFailed', { count: written.failed }), isError: true });
    if (!disposed) {
      repairDialog.value = {
        step: 'result',
        replaced: written.replaced,
        notFound,
        canUndo: written.cells.length > 0,
      };
    }
  }

  /** “换到新位置”的点击里同步调用：先让 Host 弹系统确认框，同意后再查、再换。 */
  function confirmRepair(): void {
    const state = pendingRepair;
    pendingRepair = null;
    repairDialog.value = null;
    if (!state || !port) return;
    const targets = [...new Set(state.plan.moves.values())].slice(0, LOCAL_FILE_AUTHORIZATION_LIMIT);
    const request = port.confirmPaths({ locators: targets });
    void request
      .then(reply => {
        if (!reply.ok) {
          showNotice(failureNotice(reply.reason, text()));
          return;
        }
        // 用户在系统框里点了取消：一个都不换。
        if (reply.value.state !== 'processed') return;
        return completeRepair(state, targets);
      })
      .catch(error => {
        console.warn('[base:file-links] 整批修复失败', { columnId: state.columnId, error });
        showNotice(failureNotice('failed', text()));
      });
  }

  function cancelRepair(): void {
    pendingRepair = null;
    repairDialog.value = null;
  }

  /** 结果对话框：“好”关掉；“撤回这次替换”走表格撤销栈，换回原来的路径。 */
  function finishRepair(undo: boolean): void {
    repairDialog.value = null;
    if (undo) void options.undoLast();
  }

  onScopeDispose(() => {
    disposed = true;
    focusTarget?.removeEventListener('focus', onFocus);
  });

  const runtime: FileLinksRuntime = {
    available: Boolean(port),
    platform: options.platform,
    statusOf,
    bindTransferTarget: element => port?.bindTransferTarget(element) ?? (() => undefined),
    open,
    reveal,
    confirm,
    confirmColumn,
    pick,
    takeTransfer,
    recheck: refreshNow,
    copyPath,
    writeCell,
    offerRepair,
    showNotice,
    pendingCount,
    pendingBanner,
    dismissPendingBanner,
  };

  return {
    runtime,
    openNotice,
    closeOpenNotice: () => {
      openNotice.value = null;
    },
    repairDialog,
    confirmRepair,
    cancelRepair,
    finishRepair,
  };
}
