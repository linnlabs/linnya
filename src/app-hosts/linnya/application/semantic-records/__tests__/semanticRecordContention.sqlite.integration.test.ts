import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocumentRecordTag } from 'src/domains/semantic-layer';
import { withActionActor } from 'src/domains/action-ledger';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import { expect, it } from 'vitest';
import { arrange, cleanup } from './recordPortFixture';

// 八个进程同时冷启动会占满小机器的 CPU，挤得同时运行的界面用例超时。
// CI 把这个文件放在真实进程那一步单独跑，登记在 scripts/test-runner/vitest.ci.config.ts。
function response(child: ChildProcess) {
  return new Promise<unknown>((resolve, reject) => {
    function clean() {
      child.off('exit', exit);
      child.off('message', message);
      child.off('error', error);
    }
    function message(value: unknown) {
      clean();
      resolve(value);
    }
    function exit(code: number | null) {
      clean();
      reject(new Error(`写入进程退出 ${code}`));
    }
    function error(err: Error) {
      clean();
      reject(err);
    }
    child.once('message', message).once('exit', exit).once('error', error);
  });
}

it('八个独立进程争写、争领、争收回与交付，各十二轮每轮只有一个成功', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-race-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { db, layer, port, containerId, otherContainerId, text, project } = arrange(path);
  const created = port.write({
    kind: 'create',
    containerId,
    positionKey: 'a0',
    expectedRevision: 0,
    cells: {},
  });
  assert.equal(created.kind, 'written');
  const workers: ChildProcess[] = [];
  try {
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        const worker = fork(
          join(__dirname, 'recordWriter.process.ts'),
          [path, project, created.receipt.id, text],
          { execArgv: ['--import', 'tsx'] }
        );
        workers.push(worker);
        expect(await response(worker)).toBe('ready');
      })
    );
    const ownTag = createDocumentRecordTag(db, layer, otherContainerId);
    const definitions = createSemanticFieldPort(db, project, ownTag);
    const sequence = definitions.create({name:'并发编号',valueType:'number',generated:'sequence'});
    const createInOther = (worker: ChildProcess) => {
      const reply = response(worker);
      worker.send({createIn:otherContainerId});
      return reply;
    };
    const ids = await Promise.all(workers.map(createInOther));
    const numbered = ids.map(id => {
      assert(typeof id === 'string');
      return { id, number:port.read(id)?.values[sequence.id] };
    });
    expect(numbered.map(row => row.number).sort()).toEqual([1,2,3,4,5,6,7,8]);
    const highest = numbered.find(row => row.number === 8);
    assert(highest);
    db.prepare('DELETE FROM semantic_records WHERE id=?').run(highest.id);
    const ninth = await createInOther(workers[0]);
    assert(typeof ninth === 'string');
    expect(port.read(ninth)?.values[sequence.id]).toBe(9);
    for (let revision = 1; revision <= 12; revision++) {
      const results = await Promise.all(
        workers.map(child => {
          const answer = response(child);
          child.send(revision);
          return answer;
        })
      );
      expect(results.filter(r => r === 'written')).toHaveLength(1);
      expect(results.filter(r => r === 'revision_conflict')).toHaveLength(7);
    }
    const id = created.receipt.id;
    for (let revision = 13; revision < 37; revision += 2) {
      const results = await Promise.all(workers.map(child => {
        const answer = response(child);
        child.send({kind:'claim',revision});
        return answer;
      }));
      expect(results.filter(kind => kind === 'written')).toHaveLength(1);
      expect(results.filter(kind => kind === 'claimed_by_other')).toHaveLength(7);
      const winner = workers[results.indexOf('written')];
      expect(port.read(id)).toMatchObject({revision:revision+1,claimedByConversationId:`dialog-${winner.pid}`});
      const released = response(winner);
      winner.send({kind:'release',revision:revision+1});
      expect(await released).toBe('written');
    }
    expect(port.read(id)).toMatchObject({revision:37,claimedByConversationId:null});
    const owner = { kind: 'run', conversationId: 'inspector', runId: 'inspect', rootRunId: 'inspect', parentRunId: null, toolCallId: null } as const;
    let revision = 37;
    for (let round = 0; round < 12; round++) {
      const claimed = withActionActor(owner, () => port.write({ kind: 'claim', id, expectedRevision: revision }));
      assert.equal(claimed.kind, 'written');
      const base = claimed.receipt.revision;
      const results = await Promise.all(workers.map((child, index) => {
        const answer = response(child);
        child.send({ kind: (index + round) % 2 === 0 ? 'revoke' : 'deliver', revision: base });
        return answer;
      }));
      expect(results.filter(kind => kind === 'written')).toHaveLength(1);
      const revoked = (results.indexOf('written') + round) % 2 === 0;
      revision = base + (revoked ? 1 : 2);
      expect(results.filter(kind => kind === 'claim_revoked')).toHaveLength(revoked ? 4 : 0);
      expect(results.filter(kind => kind === 'revision_conflict')).toHaveLength(revoked ? 3 : 7);
      expect(port.read(id)).toMatchObject({ revision, claimedByConversationId: null,
        values: { [text]: revoked ? '收回' : `交付-${base}` } });
    }
  } finally {
    await Promise.all(
      workers
        .filter(child => child.exitCode === null && child.signalCode === null)
        .map(
          child =>
            new Promise<void>(done => {
              child.once('exit', () => done());
              child.kill();
            })
        )
    );
  }
}, 60000);
