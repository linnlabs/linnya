import { mergeContextPolicy } from '@linnlabs/linnkit/context-manager';
import type { TokenizerPort } from '@linnlabs/linnkit/ports';
import { llm } from '@linnlabs/linnkit/runtime-kernel';
import { LINNYA_CONTEXT_POLICY_FALLBACK } from 'src/app-hosts/linnya/context-policies/defaultContextPolicy';
import { estimateTextTokens } from './estimateTextTokens';

/** Graph 与历史用量共用的默认估算器。文字由 Host 估算，消息和工具调用的结构开销由 Linnkit 统计。 */
export const defaultTokenizerPort: TokenizerPort = llm.createDefaultTokenizerPort({
  ...mergeContextPolicy({ hostFallback: LINNYA_CONTEXT_POLICY_FALLBACK }).tokenEstimation,
  estimateText: estimateTextTokens,
});
