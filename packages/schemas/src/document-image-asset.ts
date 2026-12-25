import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';

/** 受管图片跨进程只传身份、媒体事实与内存字节，不暴露本机路径。 */
export const DocumentImageAssetSchema = z.object({
  assetId: NonEmptyStringSchema,
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  byteLength: NonNegativeIntegerSchema,
  // 编码尺寸是不可变字节的事实；显示尺寸供Renderer布局，二者不能混作资产身份。
  width: PositiveIntegerSchema,
  height: PositiveIntegerSchema,
  displayWidth: PositiveIntegerSchema,
  displayHeight: PositiveIntegerSchema,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  dataUri: z.string().regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/),
}).strict();
export const DocumentImageIdentitySchema = DocumentImageAssetSchema.pick({
  assetId: true, mediaType: true, width: true, height: true, sha256: true,
});
export type DocumentImageIdentity = z.infer<typeof DocumentImageIdentitySchema>;
export type DocumentImageAsset = z.infer<typeof DocumentImageAssetSchema>;
