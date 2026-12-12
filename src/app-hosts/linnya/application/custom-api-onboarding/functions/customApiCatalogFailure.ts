import { ModelCatalogConflictError } from 'src/domains/model-catalog';
import { CustomApiOnboardingError } from '../definitions/customApiOnboardingError';

/** 只有版本冲突可原样返回，凭据存储与上游错误必须保留各操作的公开文案。 */
export function customApiCatalogFailure(
  error: unknown,
  code:
    | 'custom_api_onboarding.registration_failed'
    | 'custom_api_onboarding.update_failed'
    | 'custom_api_onboarding.removal_failed'
    | 'custom_api_onboarding.refresh_failed',
  message: string,
  statusCode = 500
): CustomApiOnboardingError {
  return error instanceof ModelCatalogConflictError
    ? new CustomApiOnboardingError(
        'custom_api_onboarding.configuration_changed',
        error.message,
        409
      )
    : new CustomApiOnboardingError(code, message, statusCode);
}
