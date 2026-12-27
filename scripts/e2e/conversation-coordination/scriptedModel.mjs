import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

/**
 * 本机回环的 OpenAI-compatible 端点，同时扮演主控和被派对话。
 * 一段对话用首条用户消息里的标记认出来，按脚本一步一步作答。脚本步骤是函数，能读到已有的工具结果，
 * 因为派活编号和决策卡编号都由 Linnya 现给，事先写不死。
 *
 * `httpError` 让这一步以模型服务报错收场，用来造出中断。
 * @typedef {{ text: string } | { tool: string, args: Record<string, unknown> } | { httpError: number }} Reply
 * @typedef {(lastToolResult: string) => Reply} Step
 * @param {ReadonlyArray<{ marker: string, steps: Step[] }>} scripts 靠前的先匹配；派单正文会出现在主控的上下文里，所以主控要排在被派对话前面。
 */
export async function startScriptedModel(scripts) {
  const apiKey = `coordination-fixture-${randomUUID()}`;
  const progress = new Map(scripts.map(script => [script.marker, 0]));
  const errors = [];

  function nextReply(messages) {
    const transcript = JSON.stringify(messages);
    const script = scripts.find(item => transcript.includes(item.marker));
    if (!script) throw new Error(`no script matches: ${transcript.slice(-300)}`);
    const index = progress.get(script.marker);
    const step = script.steps[index];
    if (!step) throw new Error(`${script.marker} has no step ${index}`);
    const lastTool = messages.filter(message => message.role === 'tool').slice(-1)[0]?.content ?? '';
    const reply = step(typeof lastTool === 'string' ? lastTool : JSON.stringify(lastTool));
    progress.set(script.marker, index + 1);
    return reply;
  }

  const server = createServer(async (request, response) => {
    try {
      if (request.headers.authorization !== `Bearer ${apiKey}`) throw new Error('fixture credential mismatch');
      let body = '';
      for await (const chunk of request) body += chunk;
      const reply = nextReply(JSON.parse(body).messages);
      if ('httpError' in reply) {
        response.writeHead(reply.httpError, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'scripted failure', type: 'invalid_request_error' } }));
        return;
      }
      const base = { id: `fixture-${randomUUID()}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'coordination-fixture' };
      const delta = 'text' in reply
        ? { role: 'assistant', content: reply.text }
        : { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${randomUUID()}`, type: 'function',
          function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'text' in reply ? 'stop' : 'tool_calls' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`);
      response.end('data: [DONE]\n\n');
    } catch (error) {
      errors.push(error.message);
      if (!response.headersSent) response.writeHead(500);
      response.end('fixture failure');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    apiKey,
    url: `http://127.0.0.1:${server.address().port}/v1`,
    errors,
    /** 每段对话还剩几步没有走到。 */
    remaining: () => Object.fromEntries(scripts.map(({ marker, steps }) => [marker, steps.length - progress.get(marker)])),
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
    },
  };
}
