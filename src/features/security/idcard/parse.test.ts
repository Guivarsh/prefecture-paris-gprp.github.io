import { describe, expect, it } from 'vitest';
import { detectCard, parseBirthDate, parseGivenNames, parseHeight, parseIdNumber, parseName, parseNationality, parseSex } from './parse';

describe('lecture de la carte d’identité', () => {
  it('nettoie les noms et prénoms', () => {
    expect(parseName('FERRAULT |')).toBe('FERRAULT');
    expect(parseName(' le  Gall-Durand ')).toBe('LE GALL-DURAND');
    expect(parseGivenNames('Maxence, Paul;')).toBe('Maxence, Paul');
    expect(parseNationality('Français 4')).toBe('Français');
  });
  it('lit la date de naissance « jj mm aaaa »', () => {
    expect(parseBirthDate('07 04 2000')).toBe('2000-04-07');
    expect(parseBirthDate('07042000 |')).toBe('2000-04-07');
    expect(parseBirthDate('31 02 2000')).toBe('');
    expect(parseBirthDate('07 04 2999')).toBe('');
    expect(parseBirthDate('0704200')).toBe('');
  });
  it('lit le sexe, la taille et le numéro du document', () => {
    expect(parseSex(' m ')).toBe('M');
    expect(parseSex('?')).toBe('');
    expect(parseHeight('185 cm')).toBe('185');
    expect(parseHeight('18 5cm')).toBe('');
    expect(parseIdNumber('nj0w 833-ma')).toBe('NJ0W833MA');
  });
  it('repère la carte dans une capture plus grande', () => {
    // Image 100×100 sombre, carte claire de (20,30) à (80,70).
    const f = detectCard(100, 100, (x, y) => x >= 20 && x < 80 && y >= 30 && y < 70);
    expect(f).toEqual({ x: 0.2, y: 0.3, w: 0.6, h: 0.4 });
    expect(detectCard(10, 10, () => true)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(detectCard(10, 10, () => false)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});
