import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';
import { useCustomModelRegistrationEntryStore } from '../store/customModelRegistrationEntryStore';

export function requestCustomCapabilityModelRegistration(
  modelKind: CustomCapabilityModelKind
): void {
  useCustomModelRegistrationEntryStore().request(modelKind);
}

/** 读走并清空意图：只作用于紧接着的这一次打开。 */
export function takeRequestedCustomCapabilityModelKind(): CustomCapabilityModelKind | null {
  const store = useCustomModelRegistrationEntryStore();
  const modelKind = store.requestedModelKind;
  store.clear();
  return modelKind;
}
