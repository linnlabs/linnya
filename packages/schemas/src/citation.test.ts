import { describe, expect, it } from 'vitest';

import { ConversationCitationSchema, HttpCitationUrlSchema, SearchResultCitationSchema } from './citation';

const web = {
  ref: 'ABC234',
  index: 1,
  sourceType: 'web',
  docTitle: '项目资料',
  snippet: '摘要',
};

describe('网页引用地址', () => {
  it.each(['', '  ', 'abc', 'https://', 'file:///tmp/example', 'mailto:abc@example.org'])(
    '拒绝 %j 并将搜索和会话中的错误定位到地址',
    url => {
      expect(HttpCitationUrlSchema.safeParse(url).success).toBe(false);
      for (const schema of [SearchResultCitationSchema, ConversationCitationSchema]) {
        expect(schema.safeParse({ ...web, url })).toMatchObject({
          success: false,
          error: { issues: [{ path: ['url'] }] },
        });
      }
    },
  );

  it.each(['http://localhost:3000', 'https://example.org/资料?q=1#段落'])(
    '从搜索到会话保留 %s 并去除首尾空白',
    url => {
      const result = SearchResultCitationSchema.parse({ ...web, url: `  ${url}  ` });
      expect(ConversationCitationSchema.parse(result)).toEqual({ ...web, url });
    },
  );
});
