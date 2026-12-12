import assert from 'node:assert/strict';
import { createFinalAnswerEvent, createUserInputEvent, routeRuntimeEvent } from '@linnlabs/linnkit/contracts';
import { serializeStoredRuntimeEvent } from '../../../src/app-hosts/linnya/adapters/persistence/event-store/functions/runtimeEventStorageCodec.ts';

const conversationId = 'e2e-conversation-b';

export function seedBottomReturnHistory(db) {
  const insert = db.prepare(`INSERT INTO conversation_ui_messages (
    message_id, conversation_id, turn_id, role, message_type, sort_seq, timestamp,
    content, payload_json, run_id
  ) VALUES (?, ?, ?, 'assistant', 'final_answer', ?, ?, ?, ?, ?)`);
  // 同一轮追加 400 条助手消息，确保 80 条尾页和 320 条保留窗都不含用户消息。
  for (let index = 49; index <= 448; index += 1) {
    const id = `${conversationId}-long-answer-${index}`;
    insert.run(id, conversationId, `${conversationId}-turn-24`, index, Date.now() + index,
      `长轮次消息 ${index}\n\n${'用于验证历史导航和上下文用量。'.repeat(8)}`,
      JSON.stringify({ answer_id: id, is_complete: true, completion_reason: 'terminal', first_token_at: Date.now() }),
      `${conversationId}-run-24`);
  }

  // 用量从持久 RuntimeEvent 推算；分页仍使用对应的 UI read model。
  const messages = db.prepare(`
    SELECT message_id, turn_id, message_type, content, run_id, timestamp
    FROM conversation_ui_messages WHERE conversation_id = ? ORDER BY sort_seq
  `).all(conversationId);
  const insertRun = db.prepare(`
    INSERT INTO runs (id, conversation_id, kind, status, start_ts)
    VALUES (?, ?, 'agent', 'completed', ?)
  `);
  const insertEvent = db.prepare(`
    INSERT INTO events (id, run_id, type, payload, ts) VALUES (?, ?, ?, ?, ?)
  `);
  let lastEventRowid;
  for (const { message_id: id, turn_id: turnId, message_type: type, content, run_id: runId, timestamp } of messages) {
    if (type === 'user_input') insertRun.run(runId, conversationId, timestamp);
    const fact = type === 'user_input'
      ? createUserInputEvent(id, conversationId, turnId, content, { timestamp })
      : createFinalAnswerEvent(id, conversationId, turnId, content, { timestamp, completion_reason: 'terminal' });
    const event = routeRuntimeEvent(fact, { run_id: runId, lane: 'foreground', visibility: 'conversation' });
    lastEventRowid = insertEvent.run(id, runId, type, serializeStoredRuntimeEvent(event), timestamp).lastInsertRowid;
  }
  db.prepare(`UPDATE conversations SET total_events = ?, last_event_at = ? WHERE conversation_id = ?`)
    .run(messages.length, messages.at(-1).timestamp, conversationId);
  db.prepare(`UPDATE conversation_ui_projection_state SET last_event_rowid = ? WHERE conversation_id = ?`)
    .run(lastEventRowid, conversationId);
}

export async function runBottomReturnScenario({ cdp, evaluate, waitFor }) {
  // 只登记模型 route；历史用量走本地估算，整个场景不会发送推理请求。
  const { modelId, estimate } = await evaluate(cdp, `(async () => {
    const { apiFetch, getApiBaseUrl } = await import('/apps/renderer/shared/services/localApiClient.ts');
    const baseUrl = await getApiBaseUrl();
    const registration = await apiFetch(baseUrl + '/api/v1/custom-api-onboarding/models', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: ${JSON.stringify(JSON.stringify({
        provider_name: 'Bottom return fixture',
        api_format: 'openai_compatible',
        base_url: 'http://127.0.0.1:9/v1',
        api_key: 'bottom-return-fixture',
        endpoint_model_id: 'bottom-return-fixture',
        display_name: 'Bottom return fixture',
        context_window_tokens: 100_000,
        max_output_tokens: 4_096,
        supports_image_input: false,
      }))},
    });
    if (!registration.ok) throw new Error('登记回底测试模型失败：HTTP ' + registration.status);
    const { model_id: modelId } = await registration.json();
    const { loadModelCatalog, setModelPurposeBinding } = await import('/apps/renderer/domains/model-configuration/index.ts');
    await loadModelCatalog();
    setModelPurposeBinding('primary', modelId);
    const response = await apiFetch(baseUrl + '/api/v1/conversation/${conversationId}/context-usage?'
      + new URLSearchParams({ model_id: modelId }));
    if (!response.ok) throw new Error('读取回底测试用量失败：HTTP ' + response.status);
    return { modelId, estimate: await response.json() };
  })()`);
  assert.equal(estimate?.budget_model_id, modelId);
  assert.ok(estimate.components.conversation_tokens > 0, '模型估算应计入持久会话正文');
  const ratio = estimate.used_tokens / (estimate.input_budget_tokens + estimate.output_limit_tokens);
  assert.ok(ratio > 0 && ratio < 1, '测试模型需有可用上下文窗口');
  const expectedUsage = `${ratio * 100} 100`;

  await cdp.send('Network.enable');
  const requests = [];
  const usagePath = `/api/v1/conversation/${conversationId}/context-usage`;
  const queriedModels = [];
  const stop = cdp.onEvent(event => {
    if (event.method !== 'Network.requestWillBeSent') return;
    const url = new URL(event.params.request.url);
    if (/\/ui-messages\/(tail|before|after)$/.test(url.pathname)) requests.push(url.pathname.split('/').at(-1));
    if (url.pathname === usagePath) queriedModels.push(url.searchParams.get('model_id'));
  });
  const state = () => evaluate(cdp, `(async () => {
    const { useMessageWindowStore } = await import('/apps/renderer/domains/conversation/message-window/store/messageWindowStore.ts');
    const { resolveScrollContainer } = await import('/apps/renderer/domains/conversation/ui/conversationView/utils/resolveScrollContainer.ts');
    const store = useMessageWindowStore();
    const root = document.querySelector('.conversation-view');
    const viewport = root && resolveScrollContainer(root);
    return {
      ready: store.status === 'ready', before: store.hasMoreBefore, after: store.hasMoreAfter,
      rows: store.rows.length, users: store.rows.filter(row => row.message.type === 'user_input').length,
      distance: viewport ? viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop : null,
      top: viewport?.scrollTop,
      footer: document.querySelector('.panel-footer')?.getBoundingClientRect().height,
      content: root?.getBoundingClientRect().height,
      usage: document.querySelector('.context-window-usage-trigger__value')?.getAttribute('stroke-dasharray'),
    };
  })()`);
  const scroll = direction => evaluate(cdp, `(async () => {
    const { resolveScrollContainer } = await import('/apps/renderer/domains/conversation/ui/conversationView/utils/resolveScrollContainer.ts');
    const root = document.querySelector('.conversation-view');
    const viewport = root && resolveScrollContainer(root);
    if (!viewport) throw new Error('missing viewport');
    viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: ${direction === 'top' ? -500 : 500} }));
    viewport.scrollTop = ${direction === 'top' ? '0' : 'viewport.scrollHeight'};
    viewport.dispatchEvent(new Event('scroll'));
  })()`);
  const reach = async direction => {
    await waitFor(async () => {
      const current = await state();
      if (!current.ready) return false;
      await scroll(direction);
      return direction === 'top' ? !current.before && current.top < 2 : !current.after && current.distance < 2;
    }, `手动滚到${direction}`);
  };
  try {
    await evaluate(cdp, `Array.from(document.querySelectorAll('.chat-list-item'))
      .find(item => item.textContent.includes('E2E 对话 B')).click()`);
    await waitFor(async () => {
      const current = await state();
      return current.ready && !current.after && current.rows === 80 && current.users === 0
        && queriedModels.includes(modelId) && current.usage === expectedUsage;
    }, '初始尾页显示当前模型的持久上下文用量');
    await reach('top');
    console.log('[bottom-return-e2e] reached history start', await state());
    const requestStart = requests.length;
    await evaluate(cdp, `document.querySelector('.conversation-scroll-to-bottom').click()`);
    await waitFor(async () => {
      const current = await state();
      return current.ready && !current.after && current.distance < 2 && current.usage === expectedUsage;
    }, '按钮导航到真实底部并恢复用量', 8000);
    // 观察窗口落定后的延迟 scroll/ResizeObserver，不允许隐式追加历史分页。
    await new Promise(resolve => setTimeout(resolve, 600));
    const clicked = await state();
    assert.deepEqual(requests.slice(requestStart), ['tail']);
    assert.ok(clicked.distance < 2, `bottom drifted by ${clicked.distance}px`);
    assert.equal(clicked.rows, 80);
    assert.equal(clicked.users, 0);
    assert.equal(clicked.usage, expectedUsage);
    await reach('top');
    await reach('bottom');
    const manual = await state();
    assert.equal(manual.usage, clicked.usage);
    assert.equal(manual.users, 0);
    assert.equal(manual.rows, 320);
    console.log('[bottom-return-e2e]', JSON.stringify({ clicked, manual, requests }));
  } catch (error) {
    console.error('[bottom-return-e2e] failed state', await state(), { requests, queriedModels, expectedUsage });
    throw error;
  } finally {
    stop();
  }
}
