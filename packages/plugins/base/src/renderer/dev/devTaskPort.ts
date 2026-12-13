import type { JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import type {
  BaseGridTaskNoteEntry,
  BaseGridTaskPort,
  BaseGridTaskRowState,
} from '../features/grid';

interface DevTaskRecord {
  claimantLabel: string | null;
  claimedByOther: boolean;
  lastActivityAt: number | null;
  statusId: string;
  reclaimDisabledReason?: string;
}

export interface DevTaskPortOptions {
  readonly writeStatusCell: (rowId: string, statusId: string) => Promise<number> | number;
  readonly now?: () => number;
}

const RECLAIM_LOCKED_REASON = '宿主目前只允许领取对话释放任务，用户暂时不能放回他人领取的任务。';

/**
 * 开发页任务表假端口：覆盖五种状态（待办/进行中/待审核/已完成/已取消）、
 * 人的动作（放回待办/取消任务/通过/退回）、端口禁态原因、被其他对话抢先冲突与 5 条倒序交付/退回说明样例。
 */
export function createDevTaskPort(options: DevTaskPortOptions): BaseGridTaskPort {
  const nowFn = options.now ?? (() => Date.now());
  const overrides = new Map<string, DevTaskRecord>();
  const notesByRow = new Map<string, BaseGridTaskNoteEntry[]>();
  let noteSeq = 1;

  function ensureSeedNotes(rowId: string): BaseGridTaskNoteEntry[] {
    const existing = notesByRow.get(rowId);
    if (existing) return existing;
    const now = nowFn();
    if (rowId === 'r2' || rowId === 'r3') {
      // 预置 5 条时间乱序的交付说明与退回意见，验证详情面板按时间倒序展示最近 3 条并折叠其余 2 条。
      const seeded: BaseGridTaskNoteEntry[] = [
        {
          id: 'seed_n1',
          kind: 'submit',
          note: '初稿完成，已整理三组对照数据与原始出处。',
          createdAt: now - 140 * 60_000,
          authorLabel: '写作 Agent',
        },
        {
          id: 'seed_n5',
          kind: 'submit',
          note: '终稿已补齐第二章人物关系核对与引用链接，请审核。',
          createdAt: now - 4 * 60_000,
          authorLabel: '写作 Agent',
        },
        {
          id: 'seed_n3',
          kind: 'submit',
          note: '第二版补充了关键帧时间轴和预算拆分说明。',
          createdAt: now - 52 * 60_000,
          authorLabel: '写作 Agent',
        },
        {
          id: 'seed_n2',
          kind: 'return',
          note: '请核对时间线顺序并补充预算依据。',
          createdAt: now - 95 * 60_000,
          authorLabel: '审核人',
        },
        {
          id: 'seed_n4',
          kind: 'return',
          note: '第二章人物关系与设定表存在冲突，请核对后重交。',
          createdAt: now - 22 * 60_000,
          authorLabel: '审核人',
        },
      ];
      notesByRow.set(rowId, seeded);
      return seeded;
    }
    if (rowId === 'r1') {
      const seeded: BaseGridTaskNoteEntry[] = [
        {
          id: 'seed_r1_n1',
          kind: 'return',
          note: '请保留原图比例并补充镜头灯光描述。',
          createdAt: now - 35 * 60_000,
          authorLabel: '审核人',
        },
      ];
      notesByRow.set(rowId, seeded);
      return seeded;
    }
    if (rowId === 'r5') {
      const seeded: BaseGridTaskNoteEntry[] = [
        {
          id: 'seed_r5_n1',
          kind: 'return',
          note: '摘要过长，请压缩到两句话以内再提交。',
          createdAt: now - 18 * 60_000,
          authorLabel: '审核人',
        },
      ];
      notesByRow.set(rowId, seeded);
      return seeded;
    }
    return [];
  }

  // 相同的执行者显示名需要用对话标题区分。
  function devHandler(rowId: string, rec: DevTaskRecord): BaseGridTaskRowState['handler'] {
    const idx = Number(rowId.slice(1));
    const now = nowFn();
    if (rec.statusId === 'st_doing' && rec.claimantLabel)
      return {
        kind: 'claimed',
        agentLabel: 'Linnya Agent',
        conversationId: `conv-${rowId}`,
        conversationTitle: idx % 2 === 0 ? '写第二章 · 雨夜进城' : '写第三章 · 密信',
        at: now - (idx % 2 === 0 ? 26 : 41) * 60_000,
      };
    if (rec.statusId === 'st_review' || rec.statusId === 'st_done')
      return {
        kind: 'delivered',
        agentLabel: 'Linnya Agent',
        conversationId: `conv-${rowId}`,
        conversationTitle: idx % 3 === 0 ? null : '写第一章 · 开篇',
        at: now - (rec.statusId === 'st_review' ? 4 : 95) * 60_000,
      };
    return undefined;
  }

  function buildRowState(rowId: string, rec: DevTaskRecord): BaseGridTaskRowState {
    const isDoing = rec.statusId === 'st_doing';
    const isReview = rec.statusId === 'st_review';
    const claimedByOther = rec.claimedByOther && Boolean(rec.claimantLabel);
    const notes = ensureSeedNotes(rowId);

    const handler = devHandler(rowId, rec);
    return {
      rowId,
      ...(handler ? { handler } : {}),
      claimantLabel: handler?.kind === 'claimed' ? handler.agentLabel : rec.claimantLabel,
      claimedByOther,
      lastActivityAt: rec.lastActivityAt,
      actions: {
        reclaim: {
          visible: isDoing && Boolean(rec.claimantLabel),
          disabled: Boolean(rec.reclaimDisabledReason),
          ...(rec.reclaimDisabledReason ? { disabledReason: rec.reclaimDisabledReason } : {}),
        },
        approve: {
          visible: isReview,
          disabled: false,
        },
        return: {
          visible: isReview,
          disabled: false,
        },
      },
      ...(notes.length > 0 ? { notes } : {}),
    };
  }

  function resolveRecord(row: BaseWindowRow): DevTaskRecord {
    const saved = overrides.get(row.rowId);
    if (saved) return saved;
    const rawIdx = Number(row.rowId.slice(1));
    const idx = Number.isSafeInteger(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
    const statusVal = row.cells.c2;
    const statusId = typeof statusVal === 'string' ? statusVal : '';
    const now = nowFn();

    // 严格跟随行本身的状态列（网格 5 状态与看板 5 列均保持状态和动作完全一致）。
    if (statusId === 'st_doing') {
      // 第二条进行中行（网格 r6 / 看板 r7）演示端口返回「放回待办暂不可用」的禁态原因。
      const isLockedSample = idx === 6 || idx === 7;
      return {
        claimantLabel: isLockedSample ? '研究 Agent' : idx <= 2 ? '写作 Agent' : '分镜 Agent',
        claimedByOther: true,
        lastActivityAt: now - (isLockedSample ? 14 : idx <= 2 ? 5 : ((idx % 6) + 1) * 8) * 60_000,
        statusId,
        ...(isLockedSample ? { reclaimDisabledReason: RECLAIM_LOCKED_REASON } : {}),
      };
    }

    if (statusId === 'st_review') {
      return {
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - (idx <= 3 ? 4 : ((idx % 5) + 2) * 5) * 60_000,
        statusId,
      };
    }

    return {
      claimantLabel: null,
      claimedByOther: false,
      lastActivityAt:
        statusId === 'st_todo' || statusId === '' ? null : now - ((idx % 6) + 1) * 8 * 60_000,
      statusId,
    };
  }

  return {
    getRowState(row) {
      return buildRowState(row.rowId, resolveRecord(row));
    },
    // 独立页没有对话，把目标留在地址栏，方便核对点的是哪个对话。
    async openConversation(conversationId) {
      location.hash = new URLSearchParams({ conversationId }).toString();
    },
    async readNotes(_containerId, rowId) {
      return [...ensureSeedNotes(rowId)];
    },
    async executeAction(req) {
      const now = nowFn();
      // r7 演示打开表格期间被其他对话抢先改动的冲突提示。
      if (req.rowId === 'r7' && !overrides.has('r7')) {
        overrides.set('r7', {
          claimantLabel: '校对 Agent',
          claimedByOther: true,
          lastActivityAt: now,
          statusId: 'st_doing',
          reclaimDisabledReason: RECLAIM_LOCKED_REASON,
        });
        await options.writeStatusCell('r7', 'st_doing');
        return {
          ok: false,
          code: 'already_claimed',
          claimedByLabel: '校对 Agent',
          message: '任务刚刚被「校对 Agent」重新领取，请刷新后再审核。',
        };
      }

      if (req.action === 'return') {
        const trimmed = req.note?.trim() ?? '';
        if (!trimmed) {
          return { ok: false, code: 'note_required', message: '请填写退回意见。' };
        }
        const list = [...ensureSeedNotes(req.rowId)];
        list.push({
          id: `dev_note_${noteSeq++}`,
          kind: 'return',
          note: trimmed,
          createdAt: now,
          authorLabel: '审核人',
        });
        notesByRow.set(req.rowId, list);
        const nextRec: DevTaskRecord = {
          claimantLabel: null,
          claimedByOther: false,
          lastActivityAt: now,
          statusId: 'st_todo',
        };
        overrides.set(req.rowId, nextRec);
        const version = await options.writeStatusCell(req.rowId, 'st_todo');
        return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
      }

      if (req.action === 'approve') {
        const approveNote = req.note?.trim() ?? '';
        if (approveNote) {
          notesByRow.set(req.rowId, [
            ...ensureSeedNotes(req.rowId),
            {
              id: `dev_note_${noteSeq++}`,
              kind: 'approve',
              note: approveNote,
              createdAt: now,
              authorLabel: '审核人',
            },
          ]);
        }
        const nextRec: DevTaskRecord = {
          claimantLabel: null,
          claimedByOther: false,
          lastActivityAt: now,
          statusId: 'st_done',
        };
        overrides.set(req.rowId, nextRec);
        const version = await options.writeStatusCell(req.rowId, 'st_done');
        return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
      }

      if (req.action === 'reclaim') {
        const nextRec: DevTaskRecord = {
          claimantLabel: null,
          claimedByOther: false,
          lastActivityAt: now,
          statusId: 'st_todo',
        };
        overrides.set(req.rowId, nextRec);
        const version = await options.writeStatusCell(req.rowId, 'st_todo');
        return { ok: true, version, rowState: buildRowState(req.rowId, nextRec) };
      }

      return { ok: false, code: 'unsupported', message: '界面仅支持放回待办、取消任务、通过与退回操作。' };
    },
  };
}

export function isTaskStatusCellValue(value: JsonValue | undefined): value is string {
  return typeof value === 'string';
}
