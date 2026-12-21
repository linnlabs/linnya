import { mergeContextPolicy } from '@linnlabs/linnkit/context-manager';
import type { TokenizerPort } from '@linnlabs/linnkit/ports';
import { llm } from '@linnlabs/linnkit/runtime-kernel';
import { LINNYA_CONTEXT_POLICY_FALLBACK } from 'src/app-hosts/linnya/context-policies/defaultContextPolicy';
import { createCachedTokenizerPort } from './cachedTokenizerPort';

let defaultCachedTokenizer: TokenizerPort | null = null;

export function getDefaultCachedTokenizerPort(): TokenizerPort {
  defaultCachedTokenizer ??= createCachedTokenizerPort(
    llm.createDefaultTokenizerPort(
      mergeContextPolicy({ hostFallback: LINNYA_CONTEXT_POLICY_FALLBACK }).tokenEstimation,
    ),
    { linnkitDefault: true },
  );
  return defaultCachedTokenizer;
}
