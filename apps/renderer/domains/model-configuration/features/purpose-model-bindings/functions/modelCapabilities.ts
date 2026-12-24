import { modelAcceptsUserImageInput, type ModelCatalogItem } from '../../model-catalog';
import type { ModelBindingSlot } from '../definitions/modelPurposeBindings';

export function modelHasCapability(model: ModelCatalogItem, capability: string): boolean {
  return model.capabilities?.includes(capability) === true;
}

export function modelHasVisibility(model: ModelCatalogItem, visibility: string): boolean {
  return model.ui_visibility?.includes(visibility) === true;
}

export function isDocumentUploadOcrModel(model: ModelCatalogItem): boolean {
  return (
    modelHasCapability(model, 'pdf_ocr_default') ||
    (modelHasCapability(model, 'document_ocr') &&
      model.document_ocr_route?.mode === 'document_upload')
  );
}

/** 能识别 PDF 的模型。只收图片的由解析器逐页转成图片再识别，和直接收整份文档的一样可选。 */
export function isPdfOcrModel(model: ModelCatalogItem): boolean {
  return modelHasCapability(model, 'pdf_ocr_default') || modelHasCapability(model, 'document_ocr');
}

export function modelSupportsBindingSlot(model: ModelCatalogItem, slot: ModelBindingSlot): boolean {
  if (slot === 'primary') {
    return modelHasVisibility(model, 'chat') || modelHasCapability(model, 'chat');
  }
  if (slot === 'embedding') return modelHasCapability(model, 'embedding');
  if (slot === 'rerank') return modelHasCapability(model, 'rerank');
  if (slot === 'pdf_ocr') return isPdfOcrModel(model);
  if (slot === 'image_vision') {
    // 用户添加的模型用 image_input 声明能看图；vision 只出现在随目录提供的旧条目里。
    return modelHasCapability(model, 'vision') || modelAcceptsUserImageInput(model);
  }
  if (slot === 'image_generation') return modelHasCapability(model, 'image_generation');
  return modelHasCapability(model, 'audio_transcription');
}
