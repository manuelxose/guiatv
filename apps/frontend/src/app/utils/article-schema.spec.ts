import { generateEditorialArticleSchema } from './utils';

describe('generateEditorialArticleSchema author', () => {
  const base = { title: 'T', canonicalPath: '/guias/t' };

  it('marks the editorial team as an Organization linked to the editorial policy', () => {
    const schema = generateEditorialArticleSchema({ ...base, author: { name: 'Equipo editorial Guía TV' } }, 'https://x.test') as any;
    expect(schema.author['@type']).toBe('Organization');
    expect(schema.author.url).toBe('https://x.test/politica-editorial');
  });

  it('keeps a named person as a Person', () => {
    const schema = generateEditorialArticleSchema({ ...base, author: { name: 'Arturo Baroja' } }, 'https://x.test') as any;
    expect(schema.author['@type']).toBe('Person');
  });

  it('refers to the site Organization by its stable @id as publisher and as team author, never for a Person', () => {
    const team = generateEditorialArticleSchema({ ...base, author: { name: 'Equipo editorial Guía TV' } }, 'https://x.test') as any;
    expect(team.publisher['@id']).toBe('https://x.test/#organization');
    expect(team.author['@id']).toBe('https://x.test/#organization');
    const person = generateEditorialArticleSchema({ ...base, author: { name: 'Arturo Baroja' } }, 'https://x.test') as any;
    expect(person.author['@id']).toBeUndefined();
  });
});
