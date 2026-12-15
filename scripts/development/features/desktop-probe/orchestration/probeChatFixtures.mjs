import { globSync } from 'node:fs';
import { join } from 'node:path';

// 只拒绝目标请求一次。失败卡片、重试和内容解码均走产品链路。
export async function failChatRequest(run, path) {
  await run.evaluate(`(() => {
    const fetch = window.fetch;
    window.fetch = function(input, init) {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.pathname.startsWith('/api/v1/conversation/' + ${JSON.stringify(path)})) {
        window.fetch = fetch;
        return Promise.resolve(new Response(null, {status: 503}));
      }
      return fetch.call(this, input, init);
    };
  })()`);
}

// HTML 文件框不经过 Electron dialog。只交回停止种子克隆的那张 PNG，系统不弹窗也不读用户文件。
export function samplePath(root) {
  const folder = join(root, '_dev_data', 'ConversationAttachments');
  const [file] = globSync('**/*.png', { cwd: folder });
  if (!file) throw new Error('合成分区图尚未克隆');
  return join(folder, file);
}
