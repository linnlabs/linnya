import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installRestrictedSearchArtifact } from './retryCatalog.fixture.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

export async function openCitationUsingKeyboard(run, selector) {
  // 避免指针跨过引用与浮层时触发 mouseleave，键盘直接走引用按钮的可访问入口。
  await run('hover', '--at', '10,10');
  const { value: focused } = await run('eval', `(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    node.focus();
    return document.activeElement === node;
  })()`);
  assert.equal(focused, true);
  await run('press', 'Enter');
}

/** 从同一中断现场分别改变当前重试声明和恢复入口。 */
export async function verifyInterruptedSearchRetry({ up, run, evidence, before, first, previous, status, until, resumeFromCli, observeCatalog, embeddings, modelCalls }) {
  const workspace = join(up.root, 'workspace');
  const seed = join(up.root, 'interrupted-workspace');
  const directory = mkdtempSync(resolve('_dev_data/retry-declaration-'));
  const installed = join(up.root, 'plugins', 'knowledge');
  const original = join(up.root, 'interrupted-knowledge');
  const restricted = await installRestrictedSearchArtifact(directory);
  const version = JSON.parse(readFileSync('packages/plugins/knowledge/plugin.json')).version;
  const approvedManifest = JSON.parse(readFileSync(join(installed, version, 'plugin.json')));
  const narrowedManifest = JSON.parse(readFileSync(join(restricted, version, 'plugin.json')));
  const expected = structuredClone(approvedManifest);
  delete expected.coreAgentTools.find(tool => tool.name === 'knowledge_search').recovery;
  assert.deepEqual(narrowedManifest, expected);
  let initialCheckpoint;
  let initialCatalog;
  const oldAnswers = previous.filter(event => event.type === 'final_answer');
  assert.equal(oldAnswers.length, 1);
  const originalAnswerId = oldAnswers[0].body.answer_id;
  assert.ok(originalAnswerId);
  const originalEvent = previous.find(event => event.type === 'tool_output').body;
  renameSync(workspace, seed);
  renameSync(installed, original);
  try {
    for (const [entry, authorized] of [['desktop', false], ['desktop', true], ['cli', false], ['cli', true]]) {
      const grant = authorized ? 'granted' : 'revoked';
      const label = entry === 'desktop' ? grant : `${grant}-cli`;
      cpSync(authorized ? original : restricted, installed, { recursive: true });
      cpSync(seed, workspace, { recursive: true });
      let db;
      try {
        const instance = await run('up', '--size', '1440x1000', '--mode', 'bundled', '--no-build');
        db = new DatabaseSync(instance.workspaceDb, { readOnly: true });
        const checkpoint = db.prepare('SELECT state_json FROM engine_checkpoints WHERE conversation_id=?').get(before.run_id);
        const checkpointHash = digest(checkpoint.state_json);
        initialCheckpoint ??= checkpointHash;
        assert.equal(checkpointHash, initialCheckpoint);
        const oldFacts = db.prepare('SELECT type,payload FROM events WHERE run_id=? ORDER BY rowid LIMIT ?');
        const readOriginalFacts = () => oldFacts.all(before.run_id, previous.length).map(row => ({ type: row.type, body: JSON.parse(row.payload) }));
        assert.deepEqual(readOriginalFacts(), previous);
        if (entry === 'desktop') {
          const { project_id } = db.prepare('SELECT project_id FROM conversations WHERE conversation_id=?').get(before.conversation_id);
          const catalog = await observeCatalog(instance, project_id);
          initialCatalog ??= catalog;
          assert.deepEqual(catalog, initialCatalog);
          evidence.json(`catalog-${grant}`, { projectId: project_id, agent: 'default', toolNames: catalog });
        }
        const outputs = () => db.prepare("SELECT payload FROM events WHERE run_id=? AND type='tool_output' ORDER BY rowid").all(before.run_id).map(row => JSON.parse(row.payload));
        assert.deepEqual(outputs(), [originalEvent]);
        const paused = await status(instance);
        assert.equal(paused.status, 'paused');
        assert.equal(paused.execution_id, before.execution_id);
        await run('open', before.conversation_id);
        const resume = '.ai-assistant-input button[aria-label="恢复"]';
        await run('wait', '--selector', resume);
        await run('shot', '--selector', '.ai-assistant-input');
        const requests = embeddings();
        const calls = modelCalls();
        if (entry === 'desktop') await run('click', '--selector', resume);
        else {
          const { receipt } = await resumeFromCli(instance);
          assert.equal(receipt.run_id, paused.run_id);
          assert.equal(receipt.turn_id, paused.turn_id);
        }
        const settled = await until(() => status(instance), value => value.execution_id !== paused.execution_id &&
          (value.status === 'completed' || (value.status === 'paused' && value.pause?.settled)), `${label} original run`, 45000);
        const events = outputs();
        const searchRequests = embeddings() - requests;
        const continuationRequests = modelCalls() - calls;
        evidence.json(`retry-${label}`, { checkpointHash, paused, settled, searchRequests, continuationRequests, outputs: events, entry, originalFacts: previous.length, retryGrant: authorized ? 'retry-read' : null });
        const checkName = authorized ? '有权重试只重发未结算检索，原 run 和 turn 完成' : '只撤回重试权，原 run 明确受阻且无模型或检索请求';
        await evidence.check(entry === 'desktop' ? checkName : `${checkName}（CLI）`, async () => {
          assert.deepEqual(readOriginalFacts(), previous);
          assert.equal(settled.run_id, before.run_id);
          assert.equal(settled.turn_id, before.turn_id);
          assert.deepEqual(events[0], originalEvent);
          assert.equal(searchRequests, authorized ? 1 : 0);
          assert.equal(continuationRequests, authorized ? 1 : 0);
          assert.deepEqual(events.map(event => event.tool_call_id), authorized ? ['first', 'second'] : ['first']);
          if (authorized) {
            assert.equal(settled.status, 'completed');
            const second = events[1].data.citations.citations[0];
            assert.deepEqual([second.ref, second.index, second.docId, second.blockId], [first.ref, 2, first.docId, first.blockId]);
            await run('wait', '--text', 'recovery-completed');
          } else {
            assert.equal(settled.pause.reason, 'tool_reconciliation_required');
            await run('wait', '--selector', resume);
          }
          await run('shot');
        });
        await evidence.check(`冷读原检索引用、编号和摘录（${label}）`, async () => {
          await run('reload');
          await run('open', before.conversation_id);
          // 同一来源在最终回答也显示 [1]。展开过程并定位中断前的那条叙述，避免误点最终回答。
          if (authorized) {
            const folded = '[data-turn-work-fold][aria-expanded="false"]';
            await run('wait', '--selector', '[data-turn-work-fold]');
            if ((await run('eval', `Boolean(document.querySelector(${JSON.stringify(folded)}))`)).value)
              await run('click', '--selector', folded);
          }
          await run('wait', '--text', 'Orchard source');
          const messageIds = (await run('eval', `[...document.querySelectorAll('.ai-message')]
            .filter(node => node.innerText.startsWith('Orchard source'))
            .map(node => node.dataset.conversationMessageId)`)).value;
          assert.deepEqual(messageIds, [originalAnswerId]);
          const selector = `[data-conversation-message-id=${JSON.stringify(messageIds[0])}] ` +
            `.conversation-citation-node[data-citation-ref="${first.ref}"][data-turn-id="${before.turn_id}"][data-display-index="1"]`;
          await run('wait', '--selector', selector);
          await run('shot');
          await openCitationUsingKeyboard(run, selector);
          const snippet = '.citation-popover .citation-snippet';
          await run('wait', '--selector', snippet);
          const panel = (await run('eval', `document.querySelector(${JSON.stringify(snippet)}).innerText`)).value;
          assert.match(panel, /Synthetic apple orchard grows apples in Taiwan/u);
          const claim = db.prepare('SELECT source_identity FROM conversation_citation_ref_claims WHERE conversation_id=? AND ref=?').get(before.conversation_id, first.ref);
          assert.deepEqual(JSON.parse(claim.source_identity), ['knowledge_base', first.docId, first.blockId]);
          assert.equal(embeddings() - requests, searchRequests);
          assert.equal(modelCalls() - calls, continuationRequests);
          evidence.json(`history-${label}`, { messageId: messageIds[0], ref: first.ref, index: first.index, source: JSON.parse(claim.source_identity), panel });
          await run('shot', '--selector', '.citation-popover');
        });
      } finally {
        db?.close();
        await run('stop');
        rmSync(workspace, { recursive: true });
        rmSync(installed, { recursive: true });
      }
    }
  } finally {
    renameSync(original, installed);
    renameSync(seed, workspace);
    rmSync(directory, { recursive: true });
  }
}
