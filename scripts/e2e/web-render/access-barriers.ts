import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { readWebPageWithLadder } from '../../../src/tools/web/webread/orchestration/readLadder';
import type { WebReadProvider } from '../../../src/tools/web/webread/providers/types';

export function serveAccessBarrierPage(route: string, response: ServerResponse): boolean {
  if (route === '/scroll-login' || route === '/scroll-summary' || route === '/scroll-removed') {
    const replacement = route === '/scroll-summary' ? '仅剩公开摘要' : '';
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><body><main style="min-height:300vh"></main><script>
      const main = document.querySelector('main');
      main.innerHTML = '<p>文章起点${'公开文章的连续正文。'.repeat(175)}文章终点</p>';
      window.addEventListener('scroll', () => {
        ${route === '/scroll-login' ? '' : `main.textContent = '${replacement}';`}
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog" style="position:fixed;inset:0;background:white">登录后继续阅读全文，立即登录</div>');
      }, {once:true});
    </script></body></html>`);
    return true;
  }
  if (route !== '/notice-header' && route !== '/notice-footer') return false;
  // 页面框架在脚本里挂载，HTTP 首跳只有空壳，必须实际经过 Chromium 和二次抽取。
  const control = route === '/notice-header'
    ? '<header><form>用户登录<input type="password"></form></header>'
    : '<footer><form>留言验证码<input class="captcha-code"></form></footer>';
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><html><body><main></main><script>
    document.querySelector('main').innerHTML = '<p>${'公开通知正文与受理日期。'.repeat(26)}</p>';
    document.body.insertAdjacentHTML('${route === '/notice-header' ? 'afterbegin' : 'beforeend'}', '${control}');
  </script></body></html>`);
  return true;
}

export async function verifyAccessBarriers(origin: string, provider: WebReadProvider, renderProvider: WebReadProvider): Promise<void> {
  for (const route of ['/notice-header', '/notice-footer']) {
    const result = await readWebPageWithLadder({ url: origin + route }, { provider, renderProvider, managedProvider: null });
    assert.equal(result.selectedProvider, 'local_render');
    assert.match(result.readResult.content, /公开通知正文与受理日期/);
  }
  const article = await readWebPageWithLadder({ url: origin + '/scroll-login' }, { provider, renderProvider, managedProvider: null });
  assert.match(article.readResult.content, /文章起点.*文章终点/);
  assert.doesNotMatch(article.readResult.content, /立即登录/);
  assert.ok(article.readResult.warnings.includes('login_overlay_after_scroll'));
  for (const route of ['/scroll-summary', '/scroll-removed']) {
    await assert.rejects(renderProvider.read({ url: origin + route }), { kind: 'login_required' });
  }
}
