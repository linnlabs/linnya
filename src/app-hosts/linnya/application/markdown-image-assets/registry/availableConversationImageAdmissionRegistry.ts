import type { AvailableConversationImageAdmission } from '../createAvailableConversationImageAdmission';

let registered: AvailableConversationImageAdmission | null = null;

/** 对话目录的准入与删除必须共用同一个生命周期，所以由 App owner 装配后登记，请求入口不自建第二份。 */
export function registerAvailableConversationImageAdmission(
  admission: AvailableConversationImageAdmission
): void {
  registered = admission;
}

export function getAvailableConversationImageAdmission(): AvailableConversationImageAdmission {
  if (!registered) {
    throw new Error('[CONVERSATION_IMAGE_ADMISSION_UNAVAILABLE] 对话图片准入尚未就绪。');
  }
  return registered;
}
