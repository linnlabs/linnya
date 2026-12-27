import { describe, expect, it, vi } from 'vitest';
import {
  checkStaticFolderWatchEligibility,
  isIgnoredWatchFilename,
  remainingFolderWatchCooldownMs,
  shouldAcceptFolderChangeRun,
} from '../functions/folderWatchRules';
import { changesTaskWork } from '../functions/taskChangeActor';
import { createSharedDirectoryWatcher } from '../orchestration/createSharedDirectoryWatcher';
import type { FolderWatchPort } from '../definitions/folderWatch';
import type { ScheduledRunRecord, ScheduledTaskRecord } from '../definitions/scheduledTaskStore';

function makeCommandTask(overrides: Partial<ScheduledTaskRecord> = {}): ScheduledTaskRecord {
  return {
    id: 'task-1',
    project_id: 'project',
    name: '导入',
    prompt: '',
    command: {
      program: 'node',
      entry: '../scripts/sync.mjs',
      cwd: '/proj/inbox',
      args: [],
      timeout_seconds: 60,
    },
    agent: 'default',
    model_config_id: null,
    schedule: { kind: 'cron', expression: '*/5 * * * *' },
    missed_policy: 'run_latest',
    permission_level: 'standard',
    clock: { cron: '*/5 * * * *', localDateTime: null },
    enabled: true,
    paused_reason: null,
    awaiting_user_enable: false,
    watch_folder: true,
    consecutive_failures: 0,
    last_viewed_at: null,
    unviewed_since_at: 0,
    checked_through_at: 0,
    checked_timezone: 'UTC',
    checked_timezone_offset: 0,
    latest_checked_at: 0,
    schedule_generation: 0,
    created_by_kind: 'user',
    created_conversation_id: null,
    created_run_id: null,
    updated_run_id: null,
    created_at: 0,
    updated_at: 0,
    revision: 0,
    deleted_at: null,
    ...overrides,
  };
}

describe('folder watch pure rules', () => {
  it('ignores hidden entries, office locks and temporary download suffixes without dropping normal files', () => {
    const ignored = [
      '.DS_Store',
      '.hidden',
      '.swp',
      '.~lock.report.docx#',
      '.com.google.Chrome.1234',
      '.git/index',
      '~$预算表.xlsx',
      '~$Report.docx',
      'batch.csv.crdownload',
      'archive.zip.part',
      'report.pdf.download',
      'sync.partial',
      'upload.filepart',
      'data.opdownload',
      'draft.tmp',
      'DRAFT.TEMP',
      'package.aria2',
      'file.!ut',
      'file.!qb',
    ];
    for (const name of ignored) {
      expect(isIgnoredWatchFilename(name), name).toBe(true);
    }

    const accepted = [
      'report.csv',
      '销售数据.xlsx',
      'invoice~2026.pdf',
      'part1.json',
      'tmp_summary.csv',
      'download_list.txt',
      null,
      undefined,
      '',
    ];
    for (const name of accepted) {
      expect(isIgnoredWatchFilename(name), String(name)).toBe(false);
    }
  });

  it('checks static eligibility for recurring standard command scripts with entry', () => {
    expect(checkStaticFolderWatchEligibility(makeCommandTask())).toBeNull();
    expect(checkStaticFolderWatchEligibility(makeCommandTask({ command: undefined }))).toMatch(/command/u);
    expect(
      checkStaticFolderWatchEligibility(
        makeCommandTask({ schedule: { kind: 'once', date: '2026-12-31', time: '09:00' } }),
      ),
    ).toMatch(/recurring/u);
    expect(checkStaticFolderWatchEligibility(makeCommandTask({ permission_level: 'read_only' }))).toMatch(/standard/u);
    expect(checkStaticFolderWatchEligibility(makeCommandTask({ permission_level: 'full_access' }))).toMatch(/standard/u);
    expect(
      checkStaticFolderWatchEligibility(
        makeCommandTask({ command: { program: 'node', cwd: '/proj/inbox', args: [], timeout_seconds: 60 } }),
      ),
    ).toMatch(/entry/u);
  });

  it('computes 60s minimum interval cooldown safely including clock rollback', () => {
    expect(remainingFolderWatchCooldownMs(100_000, null)).toBe(0);
    expect(remainingFolderWatchCooldownMs(110_000, 100_000)).toBe(50_000);
    expect(remainingFolderWatchCooldownMs(160_000, 100_000)).toBe(0);
    expect(remainingFolderWatchCooldownMs(90_000, 100_000)).toBe(0);
  });

  it('refuses folder-change queueing whenever the same task already has a queued or admitted run', () => {
    const baseRun: ScheduledRunRecord = {
      id: 'r1',
      task_id: 'task-1',
      planned_at: 1001,
      planned_local: null,
      time_zone: 'UTC',
      trigger: 'manual',
      status: 'queued',
      reason: null,
      skipped_count: 1,
      conversation_id: null,
      run_id: null,
      permission_level: 'standard',
      permission_raised_from: null,
      model_config_id: null,
      schedule_generation: 0,
      started_at: null,
      ended_at: null,
      unread_since_at: null,
      viewed_at: null,
      approval_notified_at: null,
      approval_pending: 0,
    };
    expect(shouldAcceptFolderChangeRun([], 'task-1')).toBe(true);
    expect(shouldAcceptFolderChangeRun([{ ...baseRun, task_id: 'task-2' }], 'task-1')).toBe(true);
    expect(shouldAcceptFolderChangeRun([baseRun], 'task-1')).toBe(false);
    expect(shouldAcceptFolderChangeRun([{ ...baseRun, trigger: 'schedule' }], 'task-1')).toBe(false);
    expect(shouldAcceptFolderChangeRun([{ ...baseRun, status: 'admitted' }], 'task-1')).toBe(false);
  });

  it('treats enabling watch_folder as changing task work while turning it off or omitting it does not', () => {
    const offTask = makeCommandTask({ watch_folder: false });
    const onTask = makeCommandTask({ watch_folder: true });
    expect(changesTaskWork(offTask, { watch_folder: true })).toBe(true);
    expect(changesTaskWork(offTask, { watch_folder: false })).toBe(false);
    expect(changesTaskWork(offTask, {})).toBe(false);
    expect(changesTaskWork(onTask, { watch_folder: true })).toBe(false);
    expect(changesTaskWork(onTask, { watch_folder: false })).toBe(false);
    expect(changesTaskWork(onTask, {})).toBe(false);
  });
});

describe('createSharedDirectoryWatcher', () => {
  it('shares a single underlying watcher per directory, invalidates unsubscribed callbacks and closes on last release or error', () => {
    const handles: Array<{
      directory: string;
      closed: boolean;
      emitChange: () => void;
      emitError: (err: unknown) => void;
    }> = [];

    const port: FolderWatchPort = {
      watch(directory, handlers) {
        const handle = {
          directory,
          closed: false,
          emitChange: () => handlers.onChange(),
          emitError: (err: unknown) => handlers.onError(err),
        };
        handles.push(handle);
        return {
          close() {
            handle.closed = true;
          },
        };
      },
    };

    const shared = createSharedDirectoryWatcher(port);
    const wakeA = vi.fn();
    const wakeB = vi.fn();
    const errA = vi.fn();
    const errB = vi.fn();

    const subA = shared.subscribe('/proj/inbox', { onWake: wakeA, onError: errA });
    const subB = shared.subscribe('/proj/inbox', { onWake: wakeB, onError: errB });
    expect(subA.ok && subB.ok).toBe(true);
    expect(handles).toHaveLength(1);
    expect(shared.activeDirectoryCount()).toBe(1);

    handles[0].emitChange();
    expect(wakeA).toHaveBeenCalledTimes(1);
    expect(wakeB).toHaveBeenCalledTimes(1);

    if (subA.ok) subA.unsubscribe();
    expect(handles[0].closed).toBe(false);
    handles[0].emitChange();
    expect(wakeA).toHaveBeenCalledTimes(1);
    expect(wakeB).toHaveBeenCalledTimes(2);

    if (subB.ok) subB.unsubscribe();
    expect(handles[0].closed).toBe(true);
    expect(shared.activeDirectoryCount()).toBe(0);

    // 重新订阅并验证底层报错时自动释放句柄并通知全部存活订阅者。
    const subC = shared.subscribe('/proj/inbox', { onWake: wakeA, onError: errA });
    const subD = shared.subscribe('/proj/inbox', { onWake: wakeB, onError: errB });
    expect(subC.ok && subD.ok).toBe(true);
    expect(handles).toHaveLength(2);
    handles[1].emitError(new Error('ENOENT'));
    expect(handles[1].closed).toBe(true);
    expect(shared.activeDirectoryCount()).toBe(0);
    expect(errA).toHaveBeenCalledTimes(1);
    expect(errB).toHaveBeenCalledTimes(1);
  });
});
