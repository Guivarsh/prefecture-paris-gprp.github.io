import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { RichText } from './api';

describe('mise en forme des informations', () => {
  it('gras, italique, titres, listes, liens ; aucun HTML interprété', () => {
    const { container } = render(<RichText text={'# Objet\nRappel : **tenue** *obligatoire*.\n- badge\n- arme\n\nVoir https://exemple.fr/doc. <script>alert(1)</script>'} />);
    expect(container.querySelector('h3')?.textContent).toBe('Objet');
    expect(container.querySelector('strong')?.textContent).toBe('tenue');
    expect(container.querySelector('em')?.textContent).toBe('obligatoire');
    expect([...container.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['badge', 'arme']);
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://exemple.fr/doc');
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });
});
