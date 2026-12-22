import { createModelCallSettlement } from '../../../../token-accounting';

/** 一次性执行器与受管端口共用。 */
export const textGenerationSettlement = createModelCallSettlement('TextGeneration', '文字生成');
export const { logFailure: logTextGenerationFailure, settle: settleTextGenerationAttempt } = textGenerationSettlement;
