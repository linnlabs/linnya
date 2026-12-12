import { reactive, readonly } from 'vue';
import type { CustomCapabilityApiFormat } from '@app/schemas/custom-api-onboarding';
import type {
  CustomCapabilityDraft,
  CustomCapabilityRegistrationState,
} from '../definitions/customCapabilityRegistration';

export function createCustomCapabilityRegistrationStore(apiFormat: CustomCapabilityApiFormat) {
  const state = reactive<CustomCapabilityRegistrationState>({
    form: {
      providerName: '',
      baseUrl: '',
      credentialSecret: '',
      apiFormat,
      modelId: '',
      displayName: '',
      ocrMode: 'document_upload',
      imageSizes: '',
    },
    busy: null,
    fieldErrors: {},
    error: '',
    feedback: '',
    saved: false,
  });
  return {
    state: readonly(state),
    setField<K extends keyof CustomCapabilityDraft>(key: K, value: CustomCapabilityDraft[K]) {
      state.form[key] = value;
      delete state.fieldErrors[key];
      state.error = '';
      state.feedback = '';
      state.saved = false;
    },
    setBusy(busy: CustomCapabilityRegistrationState['busy']) {
      state.busy = busy;
    },
    /** 校验失败：字段错误各自贴字段；error 只放与字段无关的那部分。 */
    setValidationFailure(
      fieldErrors: CustomCapabilityRegistrationState['fieldErrors'],
      error: string
    ) {
      state.fieldErrors = { ...fieldErrors };
      state.error = error;
      state.feedback = '';
    },
    clearFieldErrors() {
      state.fieldErrors = {};
    },
    setError(message: string) {
      state.error = message;
      state.feedback = '';
    },
    setFeedback(message: string) {
      state.feedback = message;
      state.error = '';
    },
    saved() {
      state.saved = true;
      state.form.credentialSecret = '';
    },
    clearSecret() {
      state.form.credentialSecret = '';
    },
  };
}
