import type {
  DevelopmentDataAdmissionDecision,
  DevelopmentDataStateObservation,
} from '../definitions/developmentDataState';

export function decideDevelopmentDataAdmission(input: {
  readonly mainDatabaseExists: boolean;
  readonly observation: DevelopmentDataStateObservation;
  readonly requiredEpoch: number;
}): DevelopmentDataAdmissionDecision {
  if (input.observation.kind === 'missing') {
    if (!input.mainDatabaseExists) {
      return { kind: 'initialize' };
    }
    return {
      kind: 'reject',
      observedEpoch: null,
      reason: '目录已有主数据库但缺少开发数据状态文件',
    };
  }
  if (input.observation.kind === 'invalid') {
    return {
      kind: 'reject',
      observedEpoch: null,
      reason: input.observation.reason,
    };
  }
  if (input.observation.state.epoch !== input.requiredEpoch) {
    return {
      kind: 'reject',
      observedEpoch: input.observation.state.epoch,
      reason: '开发数据 epoch 与当前代码基线不一致',
    };
  }

  return { kind: 'admit', state: input.observation.state };
}
