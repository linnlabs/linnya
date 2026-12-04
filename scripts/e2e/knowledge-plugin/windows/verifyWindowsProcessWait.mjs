import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { deriveConversationWorkDirectoryIdentity } from '../../../../src/domains/conversation-files/features/work-directory/functions/deriveConversationWorkDirectoryIdentity.ts';
import { startDeterministicOpenAiChatServer } from '../../shell-tool/harness/deterministicOpenAiChatServer.mjs';
import { launchInstalledDesktop } from './installedDesktopSession.mjs';

async function runParentTurn(app, modelId) {
  const session = await app.invoke('invoke', 'api:get-port');
  const conversationId = randomUUID();
  const response = await fetch(`http://127.0.0.1:${session.port}/api/v1/conversation/next`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-token': session.token },
    body: JSON.stringify({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', source: 'user', timestamp: Date.now(), content: 'Wait for the sample command to finish.' }],
      options: { mode: 'agent', selected_agent_id: 'default', persist: true, model_id: modelId },
    }), signal: AbortSignal.timeout(120_000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/u);
  // 只保留这段短合成轮次的业务事件，避免把会话令牌或模型原文写进证据。
  const events = (await response.text()).split(/\r?\n/u).filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5)));
  const outputs = events.filter(event => event.type === 'tool_output');
  const states = outputs.map(event => [event.tool_name, event.data?.status]);
  assert.deepEqual(states[0], ['shell', 'running'], JSON.stringify(states));
  assert.ok(outputs.slice(1, -1).some(event => event.tool_name === 'process' && event.data?.status === 'running'), JSON.stringify(states));
  const last = outputs.at(-1);
  assert.deepEqual([last.tool_name, last.data?.status, last.data?.terminal?.exitCode], ['process', 'completed', 0]);
  assert.equal(typeof last.run_id, 'string');
  assert.ok(outputs.every(event => event.run_id === last.run_id));
  return { conversationId, states };
}

export async function verifyWindowsProcessWait(executable, root) {
  const server = await startDeterministicOpenAiChatServer({ sessions: { parent: [
    { kind: 'tool_call', name: 'shell', id: 'long-shell', arguments: { kind: 'fixed', value: {
      // 第一段跨过 Windows 正式版至少 10 秒的首次等待；中途输出会提前唤醒一次 wait。
      command: "Start-Sleep -Seconds 15; Write-Output 'middle'; Start-Sleep -Seconds 8; Write-Output 'done'", initial_wait_ms: 10_000,
    } } },
    { kind: 'assistant_text', id: 'done', content: 'Sample complete.', afterProcess: { sourceToolCallId: 'long-shell', maxWaits: 8, waitTimeoutMs: 30_000 } },
  ] } });
  const samples = [];
  try {
    let firstModelId;
    let conversationDirectory;
    for (const name of ['first', 'second']) {
      const directory = path.join(root, name);
      const app = await launchInstalledDesktop(executable, directory);
      try {
        const appData = path.join(directory, 'localAppData', 'profile', 'Workspace');
        const directories = path.join(appData, 'ConversationWorkDirectories', 'v1', 'workspaces');
        const marker = `session-${name}-${randomUUID()}`;
        assert.ok((await stat(path.join(appData, 'config', 'command_permission.json'))).isFile());
        assert.ok((await stat(path.join(app.workspace, 'workspace', 'workspace.sqlite'))).isFile());
        const sample = { name, pid: app.child.pid };
        if (name === 'first') {
          const model = await app.api('/api/v1/custom-api-onboarding/models', { method: 'POST', json: {
            api_format: 'openai_compatible', provider_name: marker, endpoint_model_id: 'windows-wait',
            api_key: 'synthetic-local', display_name: marker, base_url: server.apiBaseFor('parent'),
            context_window_tokens: 32000, max_output_tokens: 2048, supports_image_input: false,
          } });
          firstModelId = model.model_id;
          const { models } = await app.api('/api/v1/models');
          assert.ok(models.some(entry => entry.id === firstModelId), '第一个 profile 能读回刚登记的模型');
          sample.turn = await runParentTurn(app, firstModelId);
          conversationDirectory = deriveConversationWorkDirectoryIdentity(sample.turn.conversationId).directoryKey;
          assert.ok((await stat(path.join(directories, conversationDirectory))).isDirectory());
          server.assertComplete();
        } else {
          const { models } = await app.api('/api/v1/models');
          assert.ok(!models.some(entry => entry.id === firstModelId), '新 profile 不应看见前一个模型');
          await assert.rejects(stat(path.join(directories, conversationDirectory)), { code: 'ENOENT' });
        }
        samples.push(sample);
      } finally {
        await app.stop();
      }
      assert.equal(app.child.exitCode, 0, '桌面应正常退出');
    }
    return samples;
  } finally {
    await server.close();
  }
}
