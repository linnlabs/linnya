import type { JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridTaskPort, BaseGridTaskRowState } from '../features/grid';

interface DevTaskRecord {
  claimantLabel: string | null;
  claimedByOther: boolean;
  lastActivityAt: number | null;
  statusId: string;
}

export interface DevTaskPortOptions {
  readonly writeStatusCell: (rowId: string, statusId: string) => number;
  readonly now?: () => number;
}

/**
 * 开发页任务表假端口：演示未领取、我已领取（可提交/释放）、被他人领取（禁用并写明是谁）及争领冲突。
 */
export function createDevTaskPort(options: DevTaskPortOptions): BaseGridTaskPort {
  const nowFn = options.now ?? (() => Date.now());
  const overrides = new Map<string, DevTaskRecord>();

  function buildRowState(rowId: string, rec: DevTaskRecord): BaseGridTaskRowState {
    const isTodo = rec.statusId === 'st_todo';
    const isDoing = rec.statusId === 'st_doing';
    const claimedByOther = rec.claimedByOther && Boolean(rec.claimantLabel);
    const otherReason =
      claimedByOther && rec.claimantLabel ? `已由「${rec.claimantLabel}」领取` : undefined;

    return {
      rowId,
      claimantLabel: rec.claimantLabel,
      claimedByOther,
      lastActivityAt: rec.lastActivityAt,
      actions: {
        claim: {
          visible: isTodo || claimedByOther,
          disabled: !isTodo || claimedByOther,
          disabledReason: otherReason,
        },
        submit: {
          visible: isDoing && !claimedByOther,
          disabled: !rec.claimantLabel,
          disabledReason: otherReason,
        },
        release: {
          visible: isDoing && !claimedByOther,
          disabled: !rec.claimantLabel,
          disabledReason: otherReason,
        },
      },
    };
  }

  function resolveRecord(row: BaseWindowRow): DevTaskRecord {
    const saved = overrides.get(row.rowId);
    if (saved) return saved;
    const rawIdx = Number(row.rowId.slice(1));
    const idx = Number.isSafeInteger(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
    const statusVal = row.cells.c2;
    const statusId = typeof statusVal === 'string' ? statusVal : 'st_todo';
    const now = nowFn();

    if (idx === 0) {
      return { claimantLabel: null, claimedByOther: false, lastActivityAt: null, statusId: 'st_todo' };
    }
    if (idx === 1) {
      return {
        claimantLabel: '我（当前会话）',
        claimedByOther: false,
        lastActivityAt: now - 4 * 60_000,
        statusId: 'st_doing',
      };
    }
    if (idx === 2) {
      return {
        claimantLabel: '写作 Agent',
        claimedByOther: true,
        lastActivityAt: now - 12 * 60_000,
        statusId: 'st_doing',
      };
    }
    if (idx === 3) {
      return {
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 25 * 60_000,
        statusId: 'st_todo',
      };
    }
    return {
      claimantLabel: statusId === 'st_doing' ? '研究 Agent' : null,
      claimedByOther: statusId === 'st_doing',
      lastActivityAt: statusId === 'st_todo' ? null : now - ((idx % 6) + 1) * 8 * 60_000,
      statusId,
    };
  }

  return {
    getRowState(row) {
      return buildRowState(row.rowId, resolveRecord(row));
    },
    async executeAction(req) {
      const now = nowFn();
      // 第 4 行（r3）专门模拟并发争领失败，返回明确争领提示并更新该行归属。
      if (req.rowId === 'r3' && req.action === 'claim' && !overrides.has('r3')) {
        overrides.set('r3', {
          claimantLabel: '研究 Agent',
          claimedByOther: true,
          lastActivityAt: now,
          statusId: 'st_doing',
        });
        options.writeStatusCell('r3', 'st_doing');
        return {
          ok: false,
          code: 'already_claimed',
          claimedByLabel: '研究 Agent',
          message: '该任务刚刚被「研究 Agent」抢先领取。',
        };
      }

      if (req.action === 'claim') {
        const nextRec: DevTaskRecord = {
          claimantLabel: '我（当前会话）',
          claimedByOther: false,
          lastActivityAt: now,
          statusId: 'st_doing',
        };
        overrides.set(req.rowId, nextRec);
        const version = options.writeStatusCell(req.rowId, 'st_doing');
        return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
      }

      if (req.action === 'submit') {
        const nextRec: DevTaskRecord = {
          claimantLabel: null,
          claimedByOther: false,
          lastActivityAt: now,
          statusId: 'st_review',
        };
        overrides.set(req.rowId, nextRec);
        const version = options.writeStatusCell(req.rowId, 'st_review');
        return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
      }

      const nextRec: DevTaskRecord = {
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now,
        statusId: 'st_todo',
      };
      overrides.set(req.rowId, nextRec);
      const version = options.writeStatusCell(req.rowId, 'st_todo');
      return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
    },
  };
}

export function isTaskStatusCellValue(value: JsonValue | undefined): value is string {
  return typeof value === 'string';
}
