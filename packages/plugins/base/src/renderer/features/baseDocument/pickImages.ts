import { adoptTableImage } from '../rowWindowTransport';

/** 传递用户选择的文件内容，宿主核验格式并建立文档归属。 */
export async function pickImages({ containerId }: { containerId: string }) {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.accept = 'image/png,image/jpeg,image/webp';
  const files = await new Promise<File[]>(resolve => {
    picker.oncancel = () => resolve([]);
    picker.onchange = () => resolve(Array.from(picker.files ?? []));
    picker.click();
  });
  return uploadImageFiles({ containerId, files });
}
export async function uploadImageFiles({
  containerId,
  files,
}: {
  containerId: string;
  files: readonly File[];
}) {
  const ids: string[] = [];
  for (const file of files) {
    const bytes = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result.slice(reader.result.indexOf(',') + 1))
          : reject(new Error('无法读取图片。'));
      reader.readAsDataURL(file);
    });
    ids.push(await adoptTableImage(containerId, bytes, file.name));
  }
  return ids;
}
