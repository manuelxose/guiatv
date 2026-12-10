import { generateItemListSchema, serializeJsonLd } from './utils';


describe('serializeJsonLd', () => {
  it('cannot be closed by a field value, and reads back unchanged', () => {
    const schema = { '@type': 'Movie', name: 'Peli </script><img src=x onerror=alert(1)>', description: 'a < b' };
    const html = `<script type="application/ld+json">${serializeJsonLd(schema)}</script>`;
    expect(html.match(/<\/script>/g)!.length).toBe(1);
    expect(html).not.toContain('<img');
    expect(JSON.parse(serializeJsonLd(schema))).toEqual(schema);
  });
});

describe('generateItemListSchema', () => {
  const base = 'https://x.test';

  it('lists each destination once and counts only the entries it emits', () => {
    // /plataformas sample: The Office three times, Cadena perpetua twice.
    const items = [
      { title: 'The Office', detailPath: '/series/the-office' },
      { title: 'Cadena perpetua', detailPath: '/peliculas/cadena-perpetua' },
      { title: 'The Office', detailPath: '/series/the-office' },
      { title: 'Aída', detailPath: '/series/aida' },
      { title: 'Cadena perpetua', detailPath: '/peliculas/cadena-perpetua' },
      { title: 'The Office', detailPath: '/series/the-office' },
    ];
    const list = generateItemListSchema(items, 'L', base) as any;
    expect(list.itemListElement.map((e: any) => [e.position, e.url])).toEqual([
      [1, 'https://x.test/series/the-office'], [2, 'https://x.test/peliculas/cadena-perpetua'], [3, 'https://x.test/series/aida'],
    ]);
    expect(list.numberOfItems).toBe(3);
  });

  it('lists every entry when the caller lifts the cap', () => {
    const items = Array.from({ length: 23 }, (_, i) => ({ title: `F${i}`, detailPath: `/peliculas/f${i}` }));
    const list = generateItemListSchema(items, 'L', base, Infinity) as any;
    expect(list.itemListElement.length).toBe(23);
    expect(list.numberOfItems).toBe(23);
  });

  it('caps a long list at 10 entries and says 10, not the input length', () => {
    const items = Array.from({ length: 23 }, (_, i) => ({ title: `P${i}`, detailPath: `/programas/p${i}` }));
    const list = generateItemListSchema(items, 'L', base) as any;
    expect(list.itemListElement.length).toBe(10);
    expect(list.numberOfItems).toBe(10);
  });

  it('never lists an airing page, which is noindex, and returns no list when nothing else is left', () => {
    const list = generateItemListSchema([
      { title: 'Telediario', detailPath: '/contenido/program:20261209_la_1_20261209210000' },
      { title: 'Pasapalabra', detailPath: '/programas/pasapalabra' },
    ], 'L', base) as any;
    expect(list.itemListElement.map((e: any) => e.url)).toEqual(['https://x.test/programas/pasapalabra']);
    expect(generateItemListSchema([{ title: 'Telediario', detailPath: '/contenido/program:x' }], 'L', base)).toBeNull();
    expect(generateItemListSchema([], 'L', base)).toBeNull();
  });
});
