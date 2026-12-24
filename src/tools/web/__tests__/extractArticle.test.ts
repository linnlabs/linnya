import { readFile } from 'node:fs/promises';
import { parseHtmlDocument } from 'src/shared/text/parseHtmlDocument';
import { describe, expect, it } from 'vitest';
import { extractArticle } from '../webread/extraction/extractArticle';

async function readFixture(name: string): Promise<string> {
  return readFile(new URL(`./fixtures/html/${name}`, import.meta.url), 'utf-8');
}

describe('extractArticle 确定性正文抽取', () => {
  it('从旧式门户的命名区域还原逐条公告，不把菜单、孤立日期或隐藏链接当成正文', () => {
    const region = (body: string) => `<div role="region" aria-label="Bulletins">${body}</div>`;
    const entry = (id: number) => `<table><tr><td><a href="./${id}.htm">年度公开市场业务公告第 ${id} 号</a> <span>2026-10-${id}</span></td></tr></table>`;
    const menu = '<a href="/menu">部门网站导航</a>';
    const html = region(menu + entry(11) + entry(12) + entry(13) + entry(11) + `<div hidden>${entry(14)}</div>`)
      + `<footer>${menu} 2026-10-10</footer>`;
    const options = { url: 'https://agency.example/news/', parseReadability: () => null };
    const { text } = extractArticle(html, options);
    expect(text).toContain('[年度公开市场业务公告第 12 号](https://agency.example/news/12.htm) 2026-10-12');
    expect(text.match(/11\.htm/g)).toHaveLength(1);
    expect(text).not.toMatch(/14\.htm|部门网站导航/);
    expect(extractArticle(region(menu + entry(12) + entry(12)) + '<footer>2026-10-20</footer>', options).text).toBe('');
    expect(extractArticle(`<article><p>本页独立正文</p></article>${html}`, options).text).toBe('本页独立正文');
  });

  it('没有命名区域的部委列表页按同一列表还原公告，响应式重复链接只算一条', () => {
    const nav = '<ul><li><a href="/">首页</a></li><li><a href="/sj/">数据</a></li><li><a href="/xw/">新闻</a></li></ul>';
    const channels = '<ul><li><a href="/sj/zxfb/">数据发布</a></li><li><a href="/sj/sjjd/">数据解读</a></li></ul>';
    // 统计局一行放三份同址链接（宽屏、窄屏、手机各显示一份），日期在 span 里。
    const entry = (id: number) => {
      const link = (cls: string) => `<a class="${cls}" href="./202611/t202611${id}.html" title="2026年第 ${id} 期统计数据发布">2026年第 ${id} 期统计数据发布</a>`;
      return `<li>${link('pc_1600')}${link('pc1200')}${link('pchide')}<span>2026-11-${id}</span></li>`;
    };
    const hot = '<ul><li><a href="/hot/1.html">热点解读一</a> <span>2026-10-01</span></li></ul>';
    // 财政部把一页公告分成几个并列的同类 ul，要合成一组才比得过侧栏。
    const pages = `<ul class="listbox">${[21, 22].map(entry).join('')}</ul><ul class="listbox">${[23, 24, 25].map(entry).join('')}</ul>`;
    const html = `<html><body><div class="header">${nav}</div><div class="left">${channels}</div>`
      + `<div class="list-content">${pages}</div>`
      + `<div class="right">${hot}${hot}</div><div class="footer">版权所有 2026-11-30</div></body></html>`;

    // 真实门户的导航远多于正文，Readability 只抽到百来字的面包屑；这里直接模拟它抽不出正文。
    const result = extractArticle(html, { url: 'https://stats.example/sj/zxfb/', parseReadability: () => null });

    expect(result.text).toContain('[2026年第 23 期统计数据发布](https://stats.example/sj/zxfb/202611/t20261123.html) 2026-11-23');
    expect(result.text.match(/t20261123\.html/g)).toHaveLength(1);
    expect(result.text).toContain('t20261121.html');
    expect(result.text).not.toMatch(/数据解读|热点解读|版权所有/);
  });

  it('门户首页按栏目还原无日期的标题列表，排除短菜单、页脚和响应式副本', () => {
    const section = (name: string, prefix: string) => `<div><h2>${name}</h2><ul>${[1, 2, 3].map(id =>
      `<li><a href="/${prefix}/${id}">${name}第 ${id} 期面向公众发布的详细说明</a></li>`).join('')}</ul></div>`;
    const news = section('本周要闻', 'news');
    const menu = '<div><h2>办事导航</h2><ul><li><a href="/a">首页</a></li><li><a href="/b">登录</a></li></ul></div>';
    const html = `<body>${menu}${news}${section('政策解读', 'policy')}${news}<footer>${section('友情链接', 'outside')}</footer></body>`;
    const options = { url: 'https://portal.example/', parseReadability: () => null };
    const { text } = extractArticle(html, options);
    expect(text).toContain('## 本周要闻');
    expect(text).toContain('[政策解读第 2 期面向公众发布的详细说明](https://portal.example/policy/2)');
    expect(text.match(/https:\/\/portal.example\/news\/1/g)).toHaveLength(1);
    expect(text).not.toMatch(/办事导航|登录|友情链接/);
    expect(extractArticle(menu + news, options).text).toBe('');
    expect(extractArticle(html, { ...options, url: 'https://portal.example/article/1' }).text).toBe('');
  });

  it.each(['article', 'div'])('首页读到同一组 %s 新闻卡的标题和摘要，普通文章仍保留正文', tag => {
    const title = (id: number) => `本周第 ${id} 条研究简报发布了最新进展`;
    const summary = '本期介绍研究团队的最新成果和未来一年的工作计划。';
    const card = (id: number) => tag === 'article'
      ? `<article><a href="/posts/${id}"><h3>${title(id)}</h3><p>${summary}</p></a><a href="/author">编辑</a></article>`
      : `<div><a href="/topic">话题</a><p><a href="/posts/${id}">${title(id)}</a></p><a href="/posts/${id}">${summary}</a><a href="/author">编辑</a></div>`;
    const feed = `<section>${[1, 2, 3, 3, 4, 5, 6].map(card).join('')}</section>`;
    const options = { url: 'https://news.example/', parseReadability: () => null };
    const { text } = extractArticle(`<body>${feed}<aside>${feed}</aside></body>`, options);
    expect(text.match(/https:\/\/news.example\/posts\//g)).toHaveLength(6);
    expect(text).toContain(title(1));
    expect(text).toContain(title(6));
    expect(text).toContain(summary);
    expect(text).not.toMatch(/编辑|话题/);
    const article = `<article><h1>专栏正文</h1><p>${'这里是文章段落。'.repeat(50)}</p></article>`;
    expect(extractArticle(article + feed, options).text).toContain('专栏正文');
  });

  it('压缩 HTML 的段落与表格数值保留边界，空单元格不与相邻数字粘连', () => {
    const result = extractArticle('<html><head><title>Capacity report</title></head><body><main>' +
      '<p>' + 'Official capacity data and scenario assumptions. '.repeat(30) + '</p>' +
      '<p>Base case</p><p>Updated case</p>' +
      '<table><tr><th>Year</th><th>Input GW</th><th>Output GW</th></tr>' +
      '<tr><td>2026</td><td>83</td><td>113</td></tr>' +
      '<tr><td>2027</td><td></td><td>120</td></tr></table></main></body></html>');
    expect(result.text).toContain('Base case\n');
    expect(result.text).toContain('Updated case');
    const table = parseHtmlDocument(result.text);
    expect(Array.from(table.querySelectorAll('tr'), row => Array.from(row.children, cell => cell.textContent)))
      .toEqual([['Year', 'Input GW', 'Output GW'], ['2026', '83', '113'], ['2027', '', '120']]);
    expect(result.text).not.toContain('202683113');
  });

  it('从真实文章 HTML 提取正文与页面元数据', async () => {
    const result = extractArticle(await readFixture('static-article.html'));
    expect(result.title).toBe('本地网页抓取的安全边界');
    expect(result.text).toContain('DNS 校验结果还需要绑定到真正的网络连接');
    expect(result).toMatchObject({
      byline: '林雅研究组',
      publishedAt: '2026-07-18T06:00:00Z',
      siteName: 'Linnya 技术观察',
      language: 'zh-CN',
    });
    expect(result.qualityScore).toBeGreaterThanOrEqual(0.8);
    expect(result.warnings).not.toContain('js_shell');
  });

  it('识别只有应用壳和脚本的 JS 页面', async () => {
    const result = extractArticle(await readFixture('js-shell.html'));
    expect(result.warnings).toContain('js_shell');
    expect(result.qualityScore).toBeLessThan(0.5);
  });

  it('显式标记 Readability 不擅长的表格主导页面', async () => {
    const result = extractArticle(await readFixture('table-page.html'));
    expect(result.warnings).toContain('table_dominant');
    expect(result.title).toBe('季度数据表');
  });

  it('正文稀疏时仍从 JSON-LD 保留标题、作者和发布时间', async () => {
    const result = extractArticle(await readFixture('jsonld-page.html'));
    expect(result).toMatchObject({
      title: 'Structured Metadata Survives Sparse Pages',
      byline: 'Ada Example',
      publishedAt: '2026-07-17T12:30:00Z',
      siteName: 'Example Newsroom',
    });
    expect(result.warnings).toContain('content_too_short');
  });

  it('Readability 明显遗漏正文时改用语义主区域，并排除不可访问与导航内容', () => {
    const result = extractArticle(`<!doctype html><html><head><title>语义页面</title></head><body>
      <nav>${'导航噪声'.repeat(200)}</nav>
      <main role="main">
        <h1>语义 DOM 正文</h1>
        <div aria-hidden="true">不可访问的隐藏指令</div>
        <textarea readonly>${'应用页面中的可访问正文内容。'.repeat(80)}</textarea>
        <pre>const answer = 42;</pre>
      </main>
      <footer>${'页脚噪声'.repeat(100)}</footer>
    </body></html>`);

    expect(result.extractor).toBe('semantic_dom');
    expect(result.title).toBe('语义 DOM 正文');
    expect(result.text).toContain('应用页面中的可访问正文内容');
    expect(result.text).toContain('const answer = 42;');
    expect(result.text).not.toContain('不可访问的隐藏指令');
    expect(result.text).not.toContain('导航噪声');
    expect(result.text).not.toContain('页脚噪声');
  });

  it('Readability 修改 DOM 前保留无显式 head 的文档标题', () => {
    const result = extractArticle(`<!doctype html><html lang="en"><meta charset="utf-8">
      <title>Global objects | Node.js Documentation</title>
      <body class="apidoc"><div id="content">
        <div role="navigation">${'Navigation '.repeat(100)}</div>
        <div role="main" id="apicontent"><section><h2>Global objects</h2>
          <p>${'Official Node.js API documentation. '.repeat(80)}</p>
        </section></div>
      </div></body></html>`);

    expect(result.title).toBe('Global objects | Node.js Documentation');
    expect(result.text).toContain('Official Node.js API documentation');
  });

  it('按浏览器语义规范化提前关闭 html 与 head 后 style 的组合结构', async () => {
    const result = extractArticle(await readFixture('malformed-government-template.html'));

    expect(result).toMatchObject({
      extractor: 'readability',
      title: '浏览器可容错的政策正文',
      warnings: [],
    });
    expect(result.text).toContain('标准 HTML 解析器应当把提前关闭根元素之后的正文重新归入唯一的文档主体');
    expect(result.text).toContain('缓存身份、结构化日志和工具错误文本必须同步新抽取语义');
  });

  it('Readability 抛错时保留已经取得的语义正文', () => {
    const result = extractArticle(`<!doctype html><html><head><title>Semantic Recovery</title></head><body>
      <main><h1>语义正文恢复</h1><p>${'已经取得的语义正文不能被增强抽取器失败推翻。'.repeat(40)}</p></main>
    </body></html>`, {
      parseReadability() {
        throw new TypeError('third-party internal failure');
      },
    });

    expect(result.extractor).toBe('semantic_dom');
    expect(result.warnings).toContain('readability_failed');
    expect(result.text).toContain('已经取得的语义正文');
  });

  it('Readability 抛错且没有语义正文时返回稳定抽取错误', () => {
    expect(() => extractArticle(`<!doctype html><html><head><title>Extraction Failure</title></head><body>
      <div>${'普通正文容器。'.repeat(40)}</div>
    </body></html>`, {
      parseReadability() {
        throw new TypeError('Cannot read properties of null (reading tagName)');
      },
    })).toThrow(expect.objectContaining({
      kind: 'extraction_error',
      message: expect.stringContaining('[WEB_READ_EXTRACTION_FAILED]'),
      details: { extractionStage: 'readability' },
    }));
  });
});
