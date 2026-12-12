import type {
  ProviderRegistration,
  ProviderRegistrationPorts,
  RegistrationFailurePolicy,
} from '../definitions/modelRegistration';

function failureType(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/** 正式连接按单个模型提交。取消只发生在完整事务之间，不能在目录写入后丢掉归属意图。 */
export async function registerConfiguredProviderModel(
  { idFactory, providerConfigurations, modelCatalog }: ProviderRegistrationPorts,
  registration: ProviderRegistration,
  policy: RegistrationFailurePolicy
) {
  const { configuredProviderId, reusableEndpoint, buildPlan, identity } = registration;
  const modelId = idFactory.create();
  const endpointResourceId = reusableEndpoint?.id ?? idFactory.create();
  const providerId = configuredProviderId ?? idFactory.create();
  const intentId = idFactory.create();
  const { model, endpoint } = buildPlan({
    modelId,
    endpointResourceId,
    configuredProviderId: providerId,
  });
  const direct = policy.source === 'Provider';
  const { logger } = policy;
  let stage: 'persist_intent' | 'register_model' = 'persist_intent';
  try {
    await providerConfigurations.beginModelRegistration({
      ...identity,
      intent_id: intentId,
      configured_provider_id: providerId,
      inference_endpoint_id: endpointResourceId,
      model_config_id: modelId,
    });
    stage = 'register_model';
    await modelCatalog.registerUserModel(model, endpoint);
  } catch (error) {
    if (policy.isOnboardingError(error)) throw error;
    if (direct)
      logger.warn('provider_model_registration.failed', {
        ...identity,
        stage,
        failure_type: failureType(error),
      });
    if (stage === 'register_model') {
      try {
        await providerConfigurations.cancelModelRegistration(intentId);
      } catch (cancelError) {
        if (direct)
          logger.warn('provider_model_registration.intent_cancel_failed', {
            ...identity,
            intent_id: intentId,
            failure_type: failureType(cancelError),
          });
        throw policy.registrationFailed(`${policy.source} 模型注册失败，配置将在下次启动时恢复`);
      }
    }
    throw policy.registrationFailed(`${policy.source} 模型注册失败`);
  }
  try {
    await providerConfigurations.completeModelRegistration(intentId);
  } catch (error) {
    // 模型已经可用。保留 intent 让启动恢复归属，返回失败会诱导用户重复注册。
    logger.warn(
      direct
        ? '模型已注册，Provider 归属将在下次启动时恢复'
        : '模型已注册，Ollama Provider 归属将在下次启动时恢复',
      {
        ...identity,
        model_config_id: modelId,
        intent_id: intentId,
        failure_type: failureType(error),
      }
    );
  }
  return { model_id: modelId, ...identity };
}
