import { describe, expect, it } from 'vitest';
import {
  suggestCapabilityProviderName,
  type ExistingProviderGroup,
} from './suggestCapabilityProviderName';

const suggest = (groups: readonly ExistingProviderGroup[], baseUrl = 'https://relay.test/v1') =>
  suggestCapabilityProviderName({
    baseUrl,
    apiFormat: 'openai_embeddings',
    kindLabel: '嵌入模型',
    groups,
  });

describe('自动命名供应商分组', () => {
  it('没有重名时用地址里的主机名；地址不可用时不给名字', () => {
    expect(suggest([])).toBe('relay.test');
    expect(suggest([], 'not a url')).toBe('');
  });

  it('接口格式和地址都相同才并入已有分组，否则另起名字，不与别的服务共用连接', () => {
    const chat = { provider_name: 'relay.test', base_url: 'https://relay.test/v1' };
    const sameService = { ...chat, capability_api_format: 'openai_embeddings' as const };
    const otherAddress = { ...sameService, base_url: 'https://relay.test/other' };
    expect(suggest([sameService])).toBe('relay.test');
    expect(suggest([chat])).toBe('relay.test · 嵌入模型');
    expect(suggest([otherAddress])).toBe('relay.test · 嵌入模型');
    expect(suggest([chat, { ...otherAddress, provider_name: 'relay.test · 嵌入模型' }])).toBe(
      'relay.test · 嵌入模型 2'
    );
  });
});
