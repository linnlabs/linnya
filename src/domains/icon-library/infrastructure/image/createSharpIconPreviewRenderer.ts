import sharp, { type OverlayOptions } from 'sharp';
import type {
  IconPreviewRendererPort,
  IconPreviewSource,
} from '../../definitions/iconPreview';

/** 界面上图标按这四个 CSS 尺寸展示；预览以两倍像素密度渲染。 */
const CSS_SIZES = [16, 24, 40, 96] as const;
const PIXEL_RATIO = 2;
const PANEL_PADDING = 16;
const ICON_GAP = 16;
const PANEL_GAP = 16;
const ROW_GAP = 12;
const OUTER_MARGIN = 16;
const PAGE_BACKGROUND = { r: 209, g: 213, b: 219 };
const LIGHT_PANEL = { r: 244, g: 246, b: 248 };
const DARK_PANEL = { r: 24, g: 27, b: 32 };
const LIGHT_TINT = { r: 0x35, g: 0x68, b: 0x9f };
const DARK_TINT = { r: 0x8f, g: 0xb8, b: 0xe6 };

const SIZES = CSS_SIZES.map(size => size * PIXEL_RATIO);
const PANEL_WIDTH = PANEL_PADDING * 2 + SIZES.reduce((sum, size) => sum + size, 0) + ICON_GAP * (SIZES.length - 1);
const PANEL_HEIGHT = Math.max(...SIZES) + PANEL_PADDING * 2;
const WIDTH = OUTER_MARGIN * 2 + PANEL_WIDTH * 2 + PANEL_GAP;

function previewHeight(rows: number): number {
  return OUTER_MARGIN * 2 + rows * PANEL_HEIGHT + Math.max(0, rows - 1) * ROW_GAP;
}

function fillRect(
  data: Uint8Array,
  width: number,
  rect: { x: number; y: number; width: number; height: number },
  color: { r: number; g: number; b: number },
): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const index = (y * width + x) * 4;
      data[index] = color.r;
      data[index + 1] = color.g;
      data[index + 2] = color.b;
      data[index + 3] = 255;
    }
  }
}

async function renderIcon(
  source: IconPreviewSource,
  size: number,
  tint: { r: number; g: number; b: number } | null,
): Promise<Buffer> {
  const resized = sharp(Buffer.from(source.content), { failOn: 'error' })
    .resize({
      width: size,
      height: size,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha();
  if (tint === null) return await resized.png().toBuffer();
  const { data, info } = await resized.raw().toBuffer({ resolveWithObject: true });
  const pixels = new Uint8Array(data);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = tint.r;
    pixels[index + 1] = tint.g;
    pixels[index + 2] = tint.b;
  }
  return await sharp(Buffer.from(pixels), {
    raw: { width: info.width, height: info.height, channels: 4 },
  }).png().toBuffer();
}

/** 每行两栏：左浅底、右深底，各按 16/24/40/96 CSS 像素的两倍摆放四个尺寸。 */
export function createSharpIconPreviewRenderer(): IconPreviewRendererPort {
  return {
    async render(sources) {
      const height = previewHeight(sources.length);
      const data = new Uint8Array(WIDTH * height * 4);
      fillRect(data, WIDTH, { x: 0, y: 0, width: WIDTH, height }, PAGE_BACKGROUND);
      for (let row = 0; row < sources.length; row += 1) {
        const top = OUTER_MARGIN + row * (PANEL_HEIGHT + ROW_GAP);
        const left = OUTER_MARGIN;
        const right = OUTER_MARGIN + PANEL_WIDTH + PANEL_GAP;
        fillRect(data, WIDTH, { x: left, y: top, width: PANEL_WIDTH, height: PANEL_HEIGHT }, LIGHT_PANEL);
        fillRect(data, WIDTH, { x: right, y: top, width: PANEL_WIDTH, height: PANEL_HEIGHT }, DARK_PANEL);
      }

      const overlay: OverlayOptions[] = [];
      for (const [row, source] of sources.entries()) {
        const top = OUTER_MARGIN + row * (PANEL_HEIGHT + ROW_GAP);
        for (const [column, size] of SIZES.entries()) {
          const offset = SIZES.slice(0, column).reduce((sum, item) => sum + item, 0)
            + ICON_GAP * column;
          const iconTop = top + Math.round((PANEL_HEIGHT - size) / 2);
          const lightX = OUTER_MARGIN + PANEL_PADDING + offset;
          const darkX = OUTER_MARGIN + PANEL_WIDTH + PANEL_GAP + PANEL_PADDING + offset;
          let lightInput: Buffer;
          let darkInput: Buffer;
          if (source.tintable) {
            lightInput = await renderIcon(source, size, LIGHT_TINT);
            darkInput = await renderIcon(source, size, DARK_TINT);
          } else {
            const plain = await renderIcon(source, size, null);
            lightInput = plain;
            darkInput = plain;
          }
          overlay.push({ input: lightInput, left: lightX, top: iconTop });
          overlay.push({ input: darkInput, left: darkX, top: iconTop });
        }
      }
      return new Uint8Array(await sharp(Buffer.from(data), {
        raw: { width: WIDTH, height, channels: 4 },
      }).composite(overlay).png().toBuffer());
    },
  };
}
