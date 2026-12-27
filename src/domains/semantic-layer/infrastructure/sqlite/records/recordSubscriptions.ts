import { AsyncResource } from 'node:async_hooks';
import type Database from 'better-sqlite3';
import {
  recordNotification,
  type RecordNotificationFact,
  type SemanticRecordNotification,
} from '@app/schemas/semantic-field-values';
import { WorkspaceDatabase } from '../../../../../infra/sqlite/workspaceDatabase';
import {
  recordNotificationTriggers,
  type RecordDocumentChangeSource,
} from './recordNotificationTriggers';

interface Subscriber {
  project: string;
  container: string | null;
  acceptsRecords(type: string): boolean;
  receive(event: SemanticRecordNotification): void;
}
interface ConnectionListeners {
  readonly records: Set<Subscriber>;
  readonly anyChange: Set<() => void>;
}
const byConnection = new WeakMap<Database.Database, ConnectionListeners>();

const definitionUpdates = new WeakMap<Database.Database, () => void>();

/** 工作线程已提交的定义变更，与主连接触发器共用订阅投递和监听者异常隔离。 */
export function notifyCommittedRecordDefinition(db: Database.Database) {
  definitionUpdates.get(db)?.();
}

export function installRecordSubscriptions(
  db: Database.Database,
  documents: RecordDocumentChangeSource
) {
  if (!(db instanceof WorkspaceDatabase)) throw new Error('订阅需要 Host 工作区主连接');
  const listeners = new Set<Subscriber>();
  const anyChange = new Set<() => void>();
  function announce() {
    for (const listener of [...anyChange]) {
      try {
        listener();
      } catch {
        /* 展示故障不能中断其他订阅或写入。 */
      }
    }
  }
  const pending = new Map<number, Subscriber[]>();
  function deliver(
    audience: Subscriber[],
    definition: boolean,
    facts: (RecordNotificationFact & { nodeType: string })[]
  ) {
    for (const sub of audience) {
      if (!listeners.has(sub)) continue;
      try {
        const visible = facts.filter(
          f => !f.nodeType || (sub.project === f.projectId && sub.acceptsRecords(f.nodeType))
        );
        const event = recordNotification(sub.project, sub.container, definition, visible);
        if (event) void Promise.resolve(sub.receive(event)).catch(() => undefined);
      } catch {
        /* 展示故障不能中断其他订阅或写入。 */
      }
    }
  }
  function flush() {
    const commits = [...pending];
    pending.clear();
    if (!db.open) return;
    // 先从临时库取走已提交的事实，再调用插件；回调可以重读窗口或发起下一笔写入。
    const deliveries = commits.map(([batch, audience]) => {
      const facts = read.all(batch);
      clear.run(batch);
      return { facts, audience, definition: facts.some(row => !row.containerId) };
    });
    for (const { facts, audience, definition } of deliveries) {
      deliver(audience, definition, facts);
    }
    // 回滚的批次没有留下事实，不算变化。
    if (deliveries.some(({ facts }) => facts.length > 0)) announce();
  }
  // 微任务通常继承写入方的运行身份；展示回调应在 Host 通知上下文中执行。
  const dispatch = AsyncResource.bind(flush);
  db.function('record_notice_enabled', () => Number(listeners.size > 0 || anyChange.size > 0));
  db.function('record_notice_batch', () => {
    const batch = db.operationId;
    if (!pending.size) queueMicrotask(dispatch);
    if (!pending.has(batch)) pending.set(batch, [...listeners]);
    return batch;
  });
  // 在 Host 开放任何业务事务前建临时设施，避免首次订阅恰逢保存点回滚而失去触发器。
  db.exec(`CREATE TEMP TABLE record_notice_facts(batch INTEGER, project TEXT, container TEXT, row_id TEXT, node_type TEXT,
    PRIMARY KEY(batch,project,container,row_id,node_type)) WITHOUT ROWID; ${recordNotificationTriggers(documents).join(';')}`);
  const read = db.prepare<[number], RecordNotificationFact & { nodeType: string }>(
    "SELECT project AS projectId,container AS containerId,nullif(row_id,'') AS rowId,node_type AS nodeType FROM temp.record_notice_facts WHERE batch=?"
  );
  const clear = db.prepare('DELETE FROM temp.record_notice_facts WHERE batch=?');
  const external = AsyncResource.bind((audience: Subscriber[]) => {
    deliver(audience, true, []);
    announce();
  });
  definitionUpdates.set(db, () => {
    const audience = [...listeners];
    if (audience.length || anyChange.size > 0) queueMicrotask(() => external(audience));
  });
  byConnection.set(db, { records: listeners, anyChange });
}

export function subscribeToRecordChanges(db: Database.Database, subscriber: Subscriber) {
  const { records } = requireListeners(db);
  records.add(subscriber);
  return () => {
    records.delete(subscriber);
  };
}

/** 任何项目的记录或列定义提交了变化。不带内容，供跨项目汇总判断要不要重读。 */
export function subscribeToAnyRecordChange(db: Database.Database, listener: () => void) {
  const { anyChange } = requireListeners(db);
  anyChange.add(listener);
  return () => {
    anyChange.delete(listener);
  };
}

function requireListeners(db: Database.Database): ConnectionListeners {
  const listeners = byConnection.get(db);
  if (!listeners) throw new Error('订阅需要已初始化的 Host 工作区主连接');
  return listeners;
}
