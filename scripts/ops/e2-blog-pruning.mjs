// E2 blog pruning (proposal approved 2026-12-10: guiaprogramaciontv.com-audit/raw/e2-proposal.md).
// Dry run (default, no writes):
//   ssh contabo "cd /var/www/guiatv && set -a && . /etc/guiatv/api.env && set +a && node --input-type=module - --dry-run" < scripts/ops/e2-blog-pruning.mjs
// Apply (only with the owner's OK in chat): the same with --apply. Every touched post is first copied, whole, to
// blog_posts_e2_backup (once per slug), so the run can be undone. Re-running changes nothing.
// The 301s and 410s themselves live in apps/frontend/scripts/ssr-server.mjs (EDITORIAL_REDIRECTS / EDITORIAL_GONE).

export const MERGED = {
  'como-ver-la-vuelta-2026-en-tv-y-streaming-canales-y-horarios': 'donde-ver-la-vuelta-2026-en-tv-y-streaming-canales-horarios-y-opcio',
  'donde-ver-deporte-gratis-en-tv-en-espana-canales-en-abierto-y-opcion': 'canales-de-television-gratis',
  'deporte-en-abierto-programacion-de-esport3-y-la-otra-semana-del-25': 'programacion-deportiva-tv',
};
export const GONE = [
  'anoche-conquiste-tebas',
  'katy-perry-the-lifetimes-tour-live-from-paris',
  'harry-potter-y-la-piedra-filosofal',
  'mejores-series-de-estreno-en-septiembre-2026-no-te-las-pierdas',
  'las-mejores-peliculas-que-llegan-a-las-plataformas-en-septiembre-de-2',
  'estrenos-de-cine-de-la-semana-que-ver-en-cines',
];
export const NOINDEX = ['el-creator-economy-forum-del-marche', 'la-pelicula-no-somos-parte-del'];
export const CLEAN = ['donde-ver-la-vuelta-2026-en-tv-y-streaming-canales-horarios-y-opcio'];
export const META_MAX = 155;

/** Plain text of stored HTML/markdown: no tags, no markdown marks, single spaces. */
export function plainText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*{1,2}|_{2}|(^|\s)#{1,6}\s|(^|\s)-{3,}(\s|$)/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The post's opening paragraphs as text (headings skipped: the stored body often starts with the title). */
export function leadParagraphs(html) {
  const paragraphs = [...String(html || '').matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => plainText(m[1])).filter((t) => t.length > 40);
  return paragraphs.length ? paragraphs.slice(0, 3).join(' ') : plainText(html);
}

/**
 * A meta description of at most 155 characters from the post's own text, never ending in an ellipsis. Sources already
 * cut with "…" are skipped (they end mid-word). Whole sentences from the first source that yields at least 70
 * characters; failing that, the first source cut before its last connector (", con", ", y", ", que"…), else at its last
 * comma or word, and closed with a full stop.
 */
export function metaFrom(sources) {
  const texts = sources.map((s) => plainText(s)).filter((t) => t && !/(…|\.\.\.)$/.test(t));
  for (const text of texts) {
    let acc = '';
    for (const sentence of text.match(/[^.!?]+[.!?]+(\s|$)/g) || []) {
      if ((acc + sentence).trim().length > META_MAX) break;
      acc += sentence;
    }
    if (acc.trim().length >= 70) return acc.trim();
  }
  const text = texts[0] || '';
  if (text.length <= META_MAX) return /[.!?]$/.test(text) ? text : `${text}.`;
  const head = text.slice(0, META_MAX - 1);
  const last = (re) => { let at = -1; for (const m of head.matchAll(re)) at = m.index; return at; };
  const connector = Math.max(last(/,\s(?:con|y|e|que|para|donde|sin|desde|según)\s/g), head.lastIndexOf(': '), head.lastIndexOf('; '));
  const cut = connector >= 70 ? connector : head.lastIndexOf(', ') >= 70 ? head.lastIndexOf(', ') : head.lastIndexOf(' ');
  return `${head.slice(0, cut).replace(/[\s,:;]+$/, '')}.`;
}

/** Markdown left inside stored HTML, as HTML: bold, italics, links; separator lines removed. */
export function cleanMarkdown(html) {
  return String(html || '')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|\/)[^)\s]*)\)/g, '<a href="$2">$1</a>')
    .replace(/<p>\s*-{3,}\s*<\/p>/g, '')
    .replace(/(^|\n)[ \t]*-{3,}[ \t]*(?=\n|$)/g, '$1');
}

export const hasMarkdown = (value) => /\*\*|\[[^\]]+\]\([^)]*\)|(^|\n|>)\s*-{3,}\s*(<|\n|$)/.test(String(value || ''));
export const metaNeedsFix = (meta) => { const m = String(meta || ''); return !m || m.length > META_MAX || /(…|\.\.\.)\s*$/.test(m) || /\*\*|#/.test(m); };

/** The `$set` for one post, or null when it needs nothing (so a second run is a no-op). */
export function planFor(post) {
  const set = {};
  if (MERGED[post.slug] || GONE.includes(post.slug)) {
    if (post.status !== 'draft' || post.reviewState !== 'rejected') {
      set.status = 'draft';
      set.reviewState = 'rejected';
      set.reviewNotes = MERGED[post.slug] ? `E2 2026-12-10: fusionado en /guias/${MERGED[post.slug]} (301).` : 'E2 2026-12-10: retirado (410).';
    }
    return Object.keys(set).length ? set : null;
  }
  if (post.status !== 'publish') return null;
  if (NOINDEX.includes(post.slug) && post.seo?.noindex !== true) set['seo.noindex'] = true;
  if (!post.publishedAt && post.createdAt) set.publishedAt = post.createdAt;
  if (CLEAN.includes(post.slug)) {
    if (hasMarkdown(post.content)) set.content = cleanMarkdown(post.content);
    if (hasMarkdown(post.excerpt)) set.excerpt = cleanMarkdown(post.excerpt);
  }
  if (metaNeedsFix(post.seo?.metaDescription)) set['seo.metaDescription'] = metaFrom([post.seo?.metaDescription, post.excerpt, leadParagraphs(post.content)]);
  return Object.keys(set).length ? set : null;
}

async function main(apply) {
  const { MongoClient } = await import('mongodb');
  const client = await MongoClient.connect(process.env.MONGODB_URI);
  try {
    const db = client.db(process.env.MONGODB_DB_NAME);
    const posts = await db.collection('blog_posts').find({}).toArray();
    const known = new Set(posts.map((p) => p.slug));
    for (const slug of [...Object.keys(MERGED), ...Object.values(MERGED), ...GONE, ...NOINDEX, ...CLEAN]) {
      if (!known.has(slug)) console.log(`WARN missing slug ${slug}`);
    }
    let changed = 0;
    for (const post of posts) {
      const set = planFor(post);
      if (!set) continue;
      changed++;
      console.log(`\n== ${post.slug}`);
      for (const [key, value] of Object.entries(set)) {
        const before = key.split('.').reduce((o, k) => o?.[k], post);
        const show = (v) => (v instanceof Date ? v.toISOString() : typeof v === 'string' && v.length > 200 ? `${v.length} chars` : JSON.stringify(v));
        console.log(`  ${key}: ${show(before)} -> ${show(value)}${key === 'seo.metaDescription' ? ` [${value.length}]` : ''}`);
      }
      if (apply) {
        const backup = db.collection('blog_posts_e2_backup');
        const { _id, ...rest } = post;
        if (!(await backup.findOne({ slug: post.slug }))) await backup.insertOne({ ...rest, _originalId: _id, backedUpAt: new Date() });
        await db.collection('blog_posts').updateOne({ _id: post._id }, { $set: { ...set, updatedAt: new Date() } });
      }
    }
    console.log(`\n${apply ? 'APPLIED' : 'DRY RUN'}: ${changed} of ${posts.length} posts ${apply ? 'changed' : 'would change'}.`);
  } finally {
    await client.close();
  }
}

const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--dry-run') ? 'dry' : null;
if (mode) main(mode === 'apply').catch((e) => { console.error('ERR', e.message); process.exit(1); });
