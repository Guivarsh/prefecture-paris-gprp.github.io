/** Recadre une image au centre en carré et la réduit (WebP, sinon JPEG). */
export const MAX_INPUT_BYTES = 8 * 1024 * 1024;
export const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];

export function checkImageFile(file: File): string | null {
  if (!ACCEPTED.includes(file.type)) return 'Format accepté : PNG, JPEG ou WebP.';
  if (file.size > MAX_INPUT_BYTES) return 'Image trop lourde (8 Mo maximum).';
  return null;
}

export async function squareThumbnail(file: File, size = 256): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Traitement d’image indisponible dans ce navigateur.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close?.();
  const toBlob = (type: string) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.88));
  const webp = await toBlob('image/webp');
  const blob = webp && webp.type === 'image/webp' ? webp : await toBlob('image/jpeg');
  if (!blob) throw new Error('Conversion de l’image impossible.');
  return blob;
}
