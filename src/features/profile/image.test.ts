import { checkImageFile } from './image';

describe('checkImageFile', () => {
  it('accepte PNG/JPEG/WebP', () => expect(checkImageFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull());
  it('refuse les autres formats', () => expect(checkImageFile(new File(['x'], 'a.gif', { type: 'image/gif' }))).toMatch(/Format/));
  it('refuse les fichiers trop lourds', () => {
    const f = new File(['x'], 'a.png', { type: 'image/png' });
    Object.defineProperty(f, 'size', { value: 9 * 1024 * 1024 });
    expect(checkImageFile(f)).toMatch(/lourde/);
  });
});
