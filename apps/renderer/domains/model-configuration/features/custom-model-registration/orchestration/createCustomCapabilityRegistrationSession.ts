import {
  CUSTOM_CAPABILITY_API_FORMATS,
  CustomCapabilityModelCommandSchema,
  type CustomCapabilityApiFormat,
  type CustomCapabilityModelKind,
} from '@app/schemas/custom-api-onboarding';
import type {
  CustomCapabilityDraft,
  CustomCapabilityRegistrationGateway,
  CustomCapabilityRegistrationMessages,
  CustomCapabilityRegistrationState,
} from '../definitions/customCapabilityRegistration';
import { CustomApiModelRegistrationError } from '../definitions/customApiModelRegistrationError';
import { createCustomCapabilityRegistrationStore } from '../store/customCapabilityRegistrationStore';
import { buildCustomCapabilityRequest } from '../functions/buildCustomCapabilityRequest';
import { resolveCustomCapabilityIssueFields } from '../functions/resolveCustomCapabilityIssueFields';
import { httpCustomCapabilityGateway } from '../infrastructure/httpCustomCapabilityGateway';

export function createCustomCapabilityRegistrationSession(
  kind: CustomCapabilityModelKind,
  refresh: () => Promise<void>,
  messages: CustomCapabilityRegistrationMessages,
  /** 分组名在提交时按最新的分组列表推出，不进草稿。 */
  resolveProviderName: (baseUrl: string, apiFormat: CustomCapabilityApiFormat) => string,
  gateway: CustomCapabilityRegistrationGateway = httpCustomCapabilityGateway
) {
  const format = CUSTOM_CAPABILITY_API_FORMATS.find(item => item.kind === kind);
  if (!format) throw new Error('Unsupported custom model kind');
  const store = createCustomCapabilityRegistrationStore(format.id);
  let active: AbortController | undefined;
  let disposed = false;
  async function run(action: 'test' | 'save') {
    if (disposed || store.state.busy || store.state.saved) return;
    const parsed = CustomCapabilityModelCommandSchema.safeParse(
      buildCustomCapabilityRequest(
        store.state.form,
        resolveProviderName(store.state.form.baseUrl, store.state.form.apiFormat)
      )
    );
    if (!parsed.success) {
      const { fields, hasUnmapped } = resolveCustomCapabilityIssueFields(parsed.error.issues);
      const fieldErrors: CustomCapabilityRegistrationState['fieldErrors'] = {};
      for (const field of fields) fieldErrors[field] = messages.fieldErrors[field];
      // 全部能落到字段上就只标字段；有认不出的失败项才补一条通用提示。
      store.setValidationFailure(fieldErrors, hasUnmapped ? messages.invalidConfiguration : '');
      return;
    }
    store.clearFieldErrors();
    const controller = new AbortController();
    active = controller;
    store.setBusy(action);
    try {
      if (action === 'test') {
        const result = await gateway.test(parsed.data, controller.signal);
        if (!disposed && !controller.signal.aborted) store.setFeedback(result.message);
      } else {
        await gateway.register(parsed.data, controller.signal);
        if (disposed) return;
        store.saved();
        try {
          await refresh();
        } catch {
          // 已经保存，只是列表没读回来；留在表单说明情况，保存按钮保持不可用以免重复添加。
          store.setError(messages.savedSyncFailed);
        }
      }
    } catch (failure: unknown) {
      if (!disposed)
        store.setError(
          controller.signal.aborted
            ? messages.testCancelled
            : failure instanceof CustomApiModelRegistrationError
              ? failure.message
              : messages.callFailed
        );
    } finally {
      store.setBusy(null);
      active = undefined;
    }
  }
  return {
    state: store.state,
    setField<K extends keyof CustomCapabilityDraft>(key: K, value: CustomCapabilityDraft[K]) {
      if (!disposed && !store.state.busy) store.setField(key, value);
    },
    test: () => run('test'),
    cancelTest() {
      if (store.state.busy !== 'test') return;
      active?.abort();
      store.setFeedback(messages.testCancelledKept);
    },
    submit: () => run('save'),
    dispose() {
      disposed = true;
      active?.abort();
      store.clearSecret();
    },
  };
}
