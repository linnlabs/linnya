import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

export const CLI = resolve('apps/linnya-cli/bin/linnya.cjs');
const exec = promisify(execFile);
export async function cli(connectionFile, args) {
  const options = {
    env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile },
    timeout: 35_000,
  };
  try {
    const { stdout } = await exec(process.execPath, [CLI, ...args], options);
    return { code: 0, value: JSON.parse(stdout) };
  } catch (error) {
    if (typeof error.code !== 'number' || !error.stderr) throw error;
    return { code: error.code, value: JSON.parse(error.stderr) };
  }
}

export function createToolCheckpoint(up, projectId) {
  function database(read, readOnly = true) {
    const db = new DatabaseSync(up.workspaceDb, { readOnly });
    try { return read(db); }
    finally { db.close(); }
  }

  const toolCall = (name, args) => [
    'tools', 'call', name, '--project', projectId, '--new-session', '--args-json', JSON.stringify(args),
  ];
  const decisionAndOutput = id => database(db => db.prepare(`
    SELECT type,payload FROM events
    WHERE run_id=? AND type IN ('tool_call_decision','tool_output') ORDER BY rowid
  `).all(id));

  async function status(connectionFile, original) {
    const { code, value } = await cli(connectionFile, [
      'status', original.conversation_id, '--run', original.run_id,
    ]);
    assert.equal(code, 0, JSON.stringify(value));
    return value.run;
  }

  async function startAtInterruptedResult(name, args) {
    // 只在合成库中拒绝一次真实工具结果提交。原 call 和执行中断点由产品写入。
    database(db => db.exec(`
      CREATE TRIGGER probe_interrupted_tool_result BEFORE INSERT ON agent_tool_results
      BEGIN SELECT RAISE(ABORT, 'probe interrupted tool result'); END
    `), false);
    let command;
    try { command = await cli(up.connectionFile, toolCall(name, args)); }
    finally { database(db => db.exec('DROP TRIGGER probe_interrupted_tool_result'), false); }
    assert.notEqual(command.code, 0, JSON.stringify(command.value));
    const latest = database(db => db.prepare(`
      SELECT id AS run_id, conversation_id FROM runs ORDER BY rowid DESC LIMIT 1
    `).get());
    const paused = await status(up.connectionFile, latest);
    assert.equal(paused.status, 'paused', JSON.stringify(command.value));
    assert.equal(paused.pause.settled, true);
    assert.equal(paused.pause.reason, 'tool_reconciliation_required');
    assert.deepEqual(decisionAndOutput(paused.run_id).map(row => row.type), ['tool_call_decision']);
    return paused;
  }

  async function resume(connectionFile, paused, body) {
    const reply = await cli(connectionFile, ['resume', paused.conversation_id, '--run', paused.run_id]);
    assert.equal(reply.code, 0, JSON.stringify(reply.value));
    const done = await status(connectionFile, paused);
    assert.equal(done.status, 'completed');
    assert.equal(done.run_id, paused.run_id);
    assert.equal(done.turn_id, paused.turn_id);
    assert.notEqual(done.execution_id, paused.execution_id);
    const events = decisionAndOutput(done.run_id);
    assert.deepEqual(events.map(row => row.type), ['tool_call_decision', 'tool_output']);
    const output = JSON.parse(events[1].payload);
    assert.equal(output.tool_name, 'read_file');
    assert.equal(output.status, 'success');
    assert.ok(events[1].payload.includes(body), events[1].payload);
    return { original: paused, completed: done, output };
  }
  return { database, toolCall, status, startAtInterruptedResult, resume, decisionAndOutput };
}
