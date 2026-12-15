import { createHash } from 'node:crypto';
import { HistoricalImageGenerationResultSchema, ImageSearchResultSchema, WebReadResultSchema, WebSearchResultSchema } from '@app/schemas';

// 所有地址只用于历史展示。CDP 在浏览器发起网络连接之前交回同一张合成分区图。
export const mediaOrigin = 'http://127.0.0.1:48321/probe-tides/';
export const mediaConversation = 'probe-coast-media';

export function mediaHistory(bytes) {
  const url = mediaOrigin + 'yearbook';
  const png = mediaOrigin + 'zones.png';
  const query = '海岸测站';
  const observation = '北岸与南岸的合成读数。';
  const citations = {
    query, searchMode: 'web',
    citations: [{ sourceType: 'web', ref: 'ABC234', index: 1, url, docTitle: '合成海岸年鉴', snippet: observation }],
  };
  const common = { evidence_store: { bundle_id: 'probe-tides' }, cacheStatus: 'miss' };
  const page = { ...common, url, title: '合成海岸年鉴', charCount: 78, truncated: false, provider: 'local_http', renderMode: 'http',
    extractor: 'readability', renderAttempted: false, escalated: false, citations: { ...citations, query: url, citations: [{ ...citations.citations[0], ref: 'DEF567' }] } };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const image = { width: 480, height: 216 };
  const media = { path: png, media_type: 'image/png', ...image };
  return [
    ['web_search', { query, deep_search: true }, WebSearchResultSchema.parse({ data: {
      ...common, query, resultCount: 1, citations, search_strategy: 'deep', subrun_ids: ['yearbook-search'],
      research: { source_notes: [{ ref: 'ABC234', source_call_id: 'yearbook', bundle_id: 'probe-tides', capture_kind: 'page_content',
        truncated: false, warnings: [], purpose: '核对两岸测站' }], summary: observation, gaps: [], conflicts: [], failures: [],
        search_count: 1, read_attempt_count: 1 },
    }, observation })],
    ['web_read', { url }, WebReadResultSchema.parse({ data: page, observation })],
    ['image_search', { query }, ImageSearchResultSchema.parse({ data: {
      query, commercial_only: false, candidates: [{ id: 'c1', source: 'wikimedia_commons', provider: 'wikimedia_commons', title: '合成分区图',
        image_url: png, download_url: png, page_url: url, thumbnail_url: png,
        license: { code: 'cc0', name: 'CC0', commercial_use: true, modifications: true, attribution_required: false }, attribution: '合成示例' }],
      sources: [{ source: 'wikimedia_commons', status: 'ok', result_count: 1 }],
    }, observation })],
    ['web_read', { url: png }, WebReadResultSchema.parse({ data: {
      ...page, url: png, title: 'zones.png', charCount: 0, extractor: 'file_download', image,
      file: { path: `web-downloads/${sha256}.png`, sha256, format: 'png', mimeType: 'image/png', byteLength: bytes.length,
        acquiredAt: '2026-01-01T00:00:00.000Z', requestedUrl: png, finalUrl: png, trust: 'untrusted_external_file' },
      citations: { ...citations, query: png, citations: [{ ...citations.citations[0], ref: 'GHT234', url: png, docTitle: 'zones.png' }] },
    }, media, observation })],
    ['generate_image', { prompt: '整理分区图' }, HistoricalImageGenerationResultSchema.parse({ data: [png], observation })],
    ['generate_image', { prompt: '输出两份分区图', n: 2 }, HistoricalImageGenerationResultSchema.parse({
      data: [png, mediaOrigin + 'copy.png'], media: [media, { ...media, path: mediaOrigin + 'copy.png' }], observation,
    })],
  ];
}
