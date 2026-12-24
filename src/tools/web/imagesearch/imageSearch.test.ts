import { describe, expect, it } from 'vitest';
import { ImageSearchResultSchema } from '@app/schemas';
import { WebHttpError } from '../../../infra/adapters/web-http/webHttpFetch';
import type { CommonsImageItem } from '../../../infra/adapters/image-search/commonsImageSearchAdapter';
import type { OpenverseImageItem } from '../../../infra/adapters/image-search/openverseImageSearchAdapter';
import { ImageSourceRegistry } from '../shared/images/imageSourceRegistry';
import { normalizeImageLicense } from './functions/normalizeImageLicense';
import { runImageSearch } from './orchestration/runImageSearch';

describe('normalizeImageLicense', () => {
  it.each([
    [{ name: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0' }, 'by-sa', true, true, true],
    [{ name: 'CC BY 4.0' }, 'by', true, true, true],
    [{ name: 'CC0' }, 'cc0', true, true, false],
    [{ name: 'Public domain' }, 'pdm', true, true, false],
    [{ code: 'by-nc-nd', version: '2.0' }, 'by-nc-nd', false, false, true],
    [{ code: 'by-nd' }, 'by-nd', true, false, true],
    [{ url: 'https://creativecommons.org/publicdomain/zero/1.0/' }, 'cc0', true, true, false],
    [{ name: 'GFDL' }, 'other', false, false, true],
  ] as const)('%o → %s', (input, code, commercial, modifications, attribution) => {
    expect(normalizeImageLicense(input)).toMatchObject({
      code, commercial_use: commercial, modifications, attribution_required: attribution,
    });
  });

  it('Openverse 只给代码时按代码与版本生成名称', () => {
    expect(normalizeImageLicense({ code: 'by', version: '2.0' }).name).toBe('CC BY 2.0');
  });
});

const commons = (title: string, extra: Partial<CommonsImageItem> = {}): CommonsImageItem => ({
  title: `File:${title}.jpg`,
  pageUrl: `https://commons.wikimedia.org/wiki/File:${title}.jpg`,
  imageUrl: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${title}.jpg`,
  thumbUrl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${title}.jpg/1920px-${title}.jpg?utm_source=commons.wikimedia.org`,
  thumbWidth: 1920,
  width: 4000,
  height: 3000,
  mime: 'image/jpeg',
  metadata: { LicenseShortName: 'CC BY 4.0' },
  ...extra,
});

const openverse = (id: string, license: string, extra: Partial<OpenverseImageItem> = {}): OpenverseImageItem => ({
  id,
  title: `Flickr ${id}`,
  imageUrl: `https://live.staticflickr.com/1/${id}_b.jpg`,
  pageUrl: `https://www.flickr.com/photos/someone/${id}`,
  width: 1024,
  height: 768,
  license,
  licenseVersion: '2.0',
  creator: 'someone',
  source: 'flickr',
  attribution: `"Flickr ${id}" by someone is licensed under CC ${license.toUpperCase()} 2.0.`,
  ...extra,
});

describe('runImageSearch', () => {
  it('作者和许可只按 HTML 规则解码一次，署名沿用同一份文字', async () => {
    const output = await runImageSearch({ query: 'art', source: 'wikimedia_commons' }, {}, {
      searchCommons: async () => ({
        tookMs: 1,
        items: [commons('Art', { metadata: {
          Artist: '<textarea>甲 &amp; 乙</textarea>',
          LicenseShortName: '<a>CC BY&nbsp;4.0</a>',
          ImageDescription: '<noscript><b>原文</b></noscript>',
        } })],
      }),
    });
    const result = ImageSearchResultSchema.parse(JSON.parse(output));
    expect(result.data.candidates[0]).toMatchObject({
      creator: '甲 & 乙',
      license: { code: 'by', name: 'CC BY 4.0' },
      description: '<b>原文</b>',
      attribution: '"Art" by 甲 & 乙, via Wikimedia Commons is licensed under CC BY 4.0. Source: https://commons.wikimedia.org/wiki/File:Art.jpg',
    });
  });

  it('两个来源交替排入候选，去掉跟踪参数，跳过不能下载的格式，并记下来源', async () => {
    const registry = new ImageSourceRegistry();
    let excluded: readonly string[] | undefined;
    const output = await runImageSearch({ query: 'ding', max_results: 4 }, { conversationId: 'conversation-1' }, {
      imageSources: registry,
      searchCommons: async () => ({
        tookMs: 1,
        items: [
          commons('A'),
          commons('Animated', { mime: 'image/gif', thumbUrl: 'https://upload.wikimedia.org/x/Animated.gif', imageUrl: 'https://upload.wikimedia.org/x/Animated.gif' }),
          commons('B'),
        ],
      }),
      searchOpenverse: async args => {
        excluded = args.excludeSources;
        return { tookMs: 1, items: [openverse('1', 'by'), openverse('2', 'cc0'), openverse('3', 'by-nc')] };
      },
    });
    const result = ImageSearchResultSchema.parse(JSON.parse(output));
    expect(excluded).toEqual(['wikimedia']);
    expect(result.data.candidates.map(candidate => [candidate.id, candidate.source, candidate.title])).toEqual([
      ['c1', 'wikimedia_commons', 'A'],
      ['c2', 'openverse', 'Flickr 1'],
      ['c3', 'wikimedia_commons', 'B'],
      ['c4', 'openverse', 'Flickr 2'],
    ]);
    expect(result.data.candidates[0]!.download_url).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/A.jpg/1920px-A.jpg');
    expect(result.data.candidates[0]!.download_width).toBe(1920);
    expect(result.data.candidates[0]!.thumbnail_url).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/A.jpg/330px-A.jpg');
    expect(result.data.candidates[1]!.thumbnail_url).toBeUndefined();
    expect(result.data.candidates[0]!.attribution).toContain('via Wikimedia Commons is licensed under CC BY 4.0');
    expect(result.data.sources).toEqual([
      { source: 'wikimedia_commons', status: 'ok', result_count: 2 },
      { source: 'openverse', status: 'ok', result_count: 2 },
    ]);
    expect(registry.lookup('conversation-1', 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/A.jpg/1920px-A.jpg?utm_source=x'))
      .toMatchObject({ foundVia: 'image_search', license: { code: 'by' } });
    expect(result.observation).toContain('[c1] 1920×1440 download (original 4000×3000); CC BY 4.0 — commercial use allowed; attribution required');
    expect(result.observation).toContain('BEGIN_UNTRUSTED_WEB_CONTENT');
  });

  it('原图不超过下载档的 Commons 候选也有界面缩略图：宽于 330 拼标准 330 档，更小用原图', async () => {
    // 照 Commons API 的真实返回：原图不超过 1920 宽时 thumburl 是带跟踪参数的原图地址，
    // thumbwidth 仍报请求的 1920，原图宽度只在 width 里。
    const original = (title: string, width: number, extra: Partial<CommonsImageItem> = {}) => commons(title, {
      imageUrl: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${title}.jpg?utm_source=commons.wikimedia.org&utm_content=original`,
      thumbUrl: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${title}.jpg?utm_source=commons.wikimedia.org&utm_content=thumbnail_unscaled`,
      thumbWidth: 1920,
      width,
      height: Math.round(width * 0.75),
      ...extra,
    });
    const output = await runImageSearch({ query: 'bronze', max_results: 4 }, { conversationId: 'conversation-1' }, {
      imageSources: new ImageSourceRegistry(),
      searchCommons: async () => ({
        tookMs: 1,
        items: [
          original('Medium', 1200),
          original('Tiny', 300),
          original('Elsewhere', 800, {
            imageUrl: 'https://upload.wikimedia.org/wikipedia/en/a/ab/Elsewhere.jpg',
            thumbUrl: 'https://upload.wikimedia.org/wikipedia/en/a/ab/Elsewhere.jpg',
          }),
        ],
      }),
      searchOpenverse: async () => ({ tookMs: 1, items: [] }),
    });
    const candidates = ImageSearchResultSchema.parse(JSON.parse(output)).data.candidates;
    const byTitle = new Map(candidates.map(candidate => [candidate.title, candidate]));

    expect(byTitle.get('Medium')).toMatchObject({
      download_url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Medium.jpg',
      thumbnail_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Medium.jpg/330px-Medium.jpg',
    });
    expect(byTitle.get('Tiny')?.thumbnail_url).toBe('https://upload.wikimedia.org/wikipedia/commons/a/ab/Tiny.jpg');
    // 不是 Commons 标准原图路径时认不出缩略图位置，不猜。
    expect(byTitle.get('Elsewhere')?.thumbnail_url).toBeUndefined();
  });

  it('commercial_only 去掉非商用许可；一个来源失败时照常返回另一个并标出失败', async () => {
    // 没有对话身份（独立基准）时不记来源：记录只属于某个对话。
    const registry = new ImageSourceRegistry();
    const output = await runImageSearch({ query: 'ding', commercial_only: true }, {}, {
      imageSources: registry,
      searchCommons: async () => {
        throw new WebHttpError('rate_limited', 'Wikimedia Commons 请求失败: HTTP 429。', { status: 429 });
      },
      searchOpenverse: async args => {
        expect(args.commercialOnly).toBe(true);
        return { tookMs: 1, items: [openverse('1', 'by-nc'), openverse('2', 'by-sa')] };
      },
    });
    const result = ImageSearchResultSchema.parse(JSON.parse(output));
    expect(result.data.candidates.map(candidate => candidate.license.code)).toEqual(['by-sa']);
    expect(result.data.sources[0]).toEqual({ source: 'wikimedia_commons', status: 'failed', result_count: 0, error_kind: 'rate_limited' });
    expect(result.observation).toContain('Wikimedia Commons failed (rate_limited)');
    expect(registry.size).toBe(0);
  });

  it('全部来源失败时报错；只查一个来源时不排除 Openverse 里的 Wikimedia', async () => {
    await expect(runImageSearch({ query: 'ding', source: 'wikimedia_commons' }, {}, {
      searchCommons: async () => {
        throw new WebHttpError('network_error', 'down');
      },
    })).rejects.toThrow(/IMAGE_SEARCH_FAILED/);

    let excluded: readonly string[] | undefined = ['unset'];
    const output = await runImageSearch({ query: 'ding', source: 'openverse' }, {}, {
      imageSources: new ImageSourceRegistry(),
      searchOpenverse: async args => {
        excluded = args.excludeSources;
        return { tookMs: 1, items: [] };
      },
    });
    expect(excluded).toBeUndefined();
    expect(JSON.parse(output).observation).toContain('No images found');
  });
});

describe('候选缩略图', () => {
  it('Commons 的 1920 档缩略图换成 330 档；Openverse 用图片编号的缩略图接口', async () => {
    const output = await runImageSearch({ query: 'ding' }, {}, {
      imageSources: new ImageSourceRegistry(),
      searchCommons: async () => ({
        tookMs: 1,
        items: [commons('Scan', {
          thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Scan.tif/lossy-page1-1920px-Scan.tif.jpg',
          mime: 'image/tiff',
        })],
      }),
      searchOpenverse: async () => ({
        tookMs: 1,
        items: [openverse('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', 'by')],
      }),
    });
    const [scan, flickr] = ImageSearchResultSchema.parse(JSON.parse(output)).data.candidates;
    expect(scan!.thumbnail_url).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Scan.tif/lossy-page1-330px-Scan.tif.jpg');
    expect(flickr!.thumbnail_url).toBe('https://api.openverse.org/v1/images/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/thumb/');
  });
});
