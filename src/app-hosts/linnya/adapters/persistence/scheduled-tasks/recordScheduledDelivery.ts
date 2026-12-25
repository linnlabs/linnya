import type Database from 'better-sqlite3';
import type { DataEntryResult } from '@app/schemas';
import type { RecordDelivery } from '../../../application/plugin-cli-shell-bridge';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';

/** 仅保存批次标识与接收方摘要。命令结束、停止和恢复只更新进程字段，不能覆盖已落库的回执。 */
export function createScheduledDeliveryRecorder(db: Database.Database, publish: () => void): RecordDelivery {
  return (runId, { pluginId, targetId, ruleId, batchId }, receive) => {
    const delivery = (result: DataEntryResult) => JSON.stringify({ pluginId, targetId, ruleId, batchId, result });
    // 提交前留下可查询的批次号。若进程在事务中退出，重启后仍能区分未确认和未提交。
    const slot = runId === undefined ? undefined : db.prepare<[string, string], { indexInRun: number }>(`
      UPDATE scheduled_task_runs SET deliveries_json =
        json_insert(COALESCE(deliveries_json, '[]'), '$[#]', json(?))
      WHERE id = ? AND status = 'admitted'
      RETURNING json_array_length(deliveries_json) - 1 AS indexInRun
    `).get(delivery({ status: 'unconfirmed' }), runId);
    // 用户删除任务时可以选择让已启动的命令继续。任务历史已不存在，插件仍保留正式回执。
    if (runId && !slot && db.prepare('SELECT 1 FROM scheduled_task_runs WHERE id = ?').get(runId)) {
      return { status: 'rejected', code: 'run_finished', message: '本次运行已结束。' };
    }
    try {
      return createWorkspaceWriteTransaction(db, () => {
        const result = receive();
        if (slot) db.prepare('UPDATE scheduled_task_runs SET deliveries_json = json_set(deliveries_json, ?, json(?)) WHERE id = ?')
          .run('$[' + slot.indexInRun + ']', delivery(result), runId);
        return result;
      })();
    } finally {
      // 接收事务结束后再通知详情页。即使事务回滚，也要让用户知道这次提交尚未确认。
      if (slot) publish();
    }
  };
}
