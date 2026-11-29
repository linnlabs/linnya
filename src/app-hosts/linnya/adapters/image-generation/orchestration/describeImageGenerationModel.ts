import type { ModelConfig } from 'src/domains/model-catalog';
import type { ImageGenerationModelAbilities } from 'src/domains/image-generation';
import { describeAiSdkImageModel } from '../capabilities/ai-sdk/registry/createAiSdkImageModel';

/**
 * 工具 schema 只暴露模型真能用的参数：画面形状看模型约束（有宽高比列表就只给宽高比），
 * 参考图看上游 package 的模型声明。没有 route 的模型不该被选成生图模型，这里返回最保守的结论。
 */
export function describeImageGenerationModel(model: ModelConfig | undefined): ImageGenerationModelAbilities {
  const aspectRatios = model?.image_generation?.allowed_aspect_ratios;
  const route = model?.image_generation_route;
  return {
    shape: aspectRatios && aspectRatios.length > 0 ? 'aspect_ratio' : 'size',
    referenceImages: route ? describeAiSdkImageModel(route).referenceImages : false,
  };
}
