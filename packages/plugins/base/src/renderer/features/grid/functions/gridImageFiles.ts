const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif|svg)$/i;

function isImageFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith('image/')) return true;
  if (!file.type && file.name && IMAGE_EXT_RE.test(file.name)) return true;
  return false;
}

/**
 * 从剪贴板或拖拽 DataTransfer 中提取所有图片文件（同时兼容 files 与 items 两种浏览器交付形式）。
 */
export function extractImageFilesFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): readonly File[] {
  if (!dataTransfer) return [];
  const files: File[] = [];
  const seen = new Set<File>();

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i += 1) {
      const file = dataTransfer.files[i];
      if (file && isImageFile(file) && !seen.has(file)) {
        seen.add(file);
        files.push(file);
      }
    }
  }

  if (files.length === 0 && dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (!item || item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file && isImageFile(file) && !seen.has(file)) {
        seen.add(file);
        files.push(file);
      }
    }
  }

  return files;
}

/**
 * dragover 阶段浏览器出于安全策略可能隐藏具体 File 对象，只按 items/types 快速判断是否携带文件/图片。
 */
export function hasImageFilesInDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): boolean {
  if (!dataTransfer) return false;
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (!item || item.kind !== 'file') continue;
      if (!item.type || item.type.toLowerCase().startsWith('image/')) {
        return true;
      }
    }
    return false;
  }
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    return extractImageFilesFromDataTransfer(dataTransfer).length > 0;
  }
  if (dataTransfer.types) {
    return Array.from(dataTransfer.types).includes('Files');
  }
  return false;
}
