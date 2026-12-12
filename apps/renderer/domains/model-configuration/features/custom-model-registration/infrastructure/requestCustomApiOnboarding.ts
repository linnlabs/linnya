import { CustomApiOnboardingErrorResponseSchema } from '@app/schemas/custom-api-onboarding';
import { requestLocalJson } from '@shared/services/localApiClient';
import type { ZodType } from 'zod';
import { CustomApiModelRegistrationError, type CustomApiModelRegistrationErrorCode } from '../definitions/customApiModelRegistrationError';

export function requestCustomApiOnboarding<T>(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body: unknown,
  response: ZodType<T>,
  options?: { signal?: AbortSignal; failure?: ZodType<{ code: CustomApiModelRegistrationErrorCode; message: string }> },
): Promise<T> {
  return requestLocalJson(`/api/v1/custom-api-onboarding/${path}`, { method, body, signal: options?.signal }, {
    success: response.parse,
    failure(payload) {
      const failure = (options?.failure ?? CustomApiOnboardingErrorResponseSchema).parse(payload);
      throw new CustomApiModelRegistrationError(failure.code, failure.message);
    },
  });
}
