import { describe, expect, it } from 'vitest';
import {
  describeCapabilityProvider,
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
  it('不占用主机名本身：同一家服务之后再添加对话模型时，对话分组可以用它', () => {
    expect(suggest([])).toBe('relay.test · 嵌入模型');
    expect(suggest([], 'not a url')).toBe('');
  });

  it('接口格式和地址都相同就并入已有分组，不论它叫什么；否则另起名字，不与别的服务共用连接', () => {
    const chat = { provider_name: 'relay.test', base_url: 'https://relay.test/v1' };
    const renamed = {
      provider_name: '我的中转服务',
      capability_api_format: 'openai_embeddings' as const,
      base_url: 'https://relay.test/v1',
    };
    const otherAddress = {
      ...renamed,
      provider_name: 'relay.test · 嵌入模型',
      base_url: 'https://relay.test/other',
    };
    expect(suggest([chat, renamed])).toBe('我的中转服务');
    expect(suggest([chat, otherAddress])).toBe('relay.test · 嵌入模型 2');
  });

  it('列表里只显示主机名，不显示为区分分组补上的种类和编号；用户改过的名字原样显示', () => {
    const base_url = 'https://relay.test/v1';
    expect(describeCapabilityProvider({ provider_name: 'relay.test · 嵌入模型 2', base_url })).toBe(
      'relay.test'
    );
    expect(describeCapabilityProvider({ provider_name: '我的中转服务', base_url })).toBe(
      '我的中转服务'
    );
  });
});
