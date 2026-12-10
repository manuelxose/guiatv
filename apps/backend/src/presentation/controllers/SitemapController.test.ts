import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invalidateSitemapCache, clearSitemapLastGood, SitemapController } from './SitemapController';

// Regression coverage for a real gap: competition/match/team detail pages
// were entirely absent from every sitemap — only the 5 static football hub
// routes were ever listed. This is the fix (sitemap-football.xml).

function fakeFootballQueryService(overrides: Partial<Record<'getCompetitions' | 'getMatches', () => Promise<any>>> = {}) {
  return {
    getCompetitions: overrides.getCompetitions ?? (async () => ({ competitions: [], meta: {} })),
    getMatches: overrides.getMatches ?? (async () => ({ matches: [], meta: {} })),
  } as any;
}

function fakeReqRes() {
  let sentXml = '';
  let statusCode = 0;
  const res: any = {
    set: () => res,
    status(code: number) {
      statusCode = code;
      return res;
    },
    send(body: string) {
      sentXml = body;
    },
  };
  return {
    req: {} as any,
    res,
    getSentXml: () => sentXml,
    getStatusCode: () => statusCode,
  };
}

test('Phase 3A entity detail paths are excluded while enabled, including warmed sitemap caches', async () => {
  const previous = process.env.CONTENT_ENTITY_PUBLIC_READ_ENABLED;
  const previousScope = process.env.CONTENT_ENTITY_PUBLIC_READ_SCOPE;
  invalidateSitemapCache();
  const controller = new SitemapController({} as any, { findByDate: async () => [{ title: 'Verified programme', tmdbId: 1, startTime: new Date() }] } as any);
  const { req, res, getSentXml } = fakeReqRes();
  try {
    process.env.CONTENT_ENTITY_PUBLIC_READ_ENABLED = 'false';
    await controller.getProgramsSitemap(req, res, (() => {}) as any);
    assert.match(getSentXml(), /\/programas\/verified-programme/);
    process.env.CONTENT_ENTITY_PUBLIC_READ_ENABLED = 'true';
    delete process.env.CONTENT_ENTITY_PUBLIC_READ_SCOPE;
    await controller.getProgramsSitemap(req, res, (() => {}) as any);
    assert.match(getSentXml(), /\/programas\/verified-programme/, 'no scope: nothing is visible, so nothing is excluded');
    process.env.CONTENT_ENTITY_PUBLIC_READ_SCOPE = 'all';
    await controller.getProgramsSitemap(req, res, (() => {}) as any);
    assert.doesNotMatch(getSentXml(), /\/programas\/verified-programme/);
    assert.match(getSentXml(), /<urlset/);
  } finally {
    if (previous === undefined) delete process.env.CONTENT_ENTITY_PUBLIC_READ_ENABLED; else process.env.CONTENT_ENTITY_PUBLIC_READ_ENABLED = previous;
    if (previousScope === undefined) delete process.env.CONTENT_ENTITY_PUBLIC_READ_SCOPE; else process.env.CONTENT_ENTITY_PUBLIC_READ_SCOPE = previousScope;
    invalidateSitemapCache();
  }
});

test('sitemap-football.xml quarantines provider-only detail URLs', async () => {
  invalidateSitemapCache(); // module-level cache — same as every other sub-sitemap in this controller
  const footballQueryService = fakeFootballQueryService({
    getCompetitions: async () => ({
      competitions: [{ slug: 'laliga', name: 'LaLiga' }],
      meta: {},
    }),
    getMatches: async () => ({
      matches: [
        {
          slug: 'real-madrid-barcelona-2026-08-21',
          status: 'scheduled',
          kickoffAt: '2026-08-21T19:00:00.000Z',
          lastUpdatedAt: '2026-08-21T10:00:00.000Z',
          homeTeam: { slug: 'real-madrid', name: 'Real Madrid' },
          awayTeam: { slug: 'barcelona', name: 'Barcelona' },
        },
      ],
      meta: {},
    }),
  });

  const controller = new SitemapController({} as any, {} as any, undefined, footballQueryService);
  const { req, res, getSentXml, getStatusCode } = fakeReqRes();
  await controller.getFootballSitemap(req, res, (() => {}) as any);

  const xml = getSentXml();
  assert.equal(getStatusCode(), 200);
  assert.doesNotMatch(xml, /\/deportes\/futbol\/competiciones\/laliga/);
  assert.doesNotMatch(xml, /\/deportes\/futbol\/partido\/real-madrid-barcelona-2026-08-21/);
  assert.doesNotMatch(xml, /\/deportes\/futbol\/equipos\/real-madrid/);
});

test('sitemap-football.xml does not leak team URLs from repeated provider matches', async () => {
  invalidateSitemapCache();
  const footballQueryService = fakeFootballQueryService({
    getMatches: async () => ({
      matches: [
        {
          slug: 'match-1',
          status: 'finished',
          kickoffAt: '2026-08-20T19:00:00.000Z',
          lastUpdatedAt: '2026-08-20T21:00:00.000Z',
          homeTeam: { slug: 'real-madrid', name: 'Real Madrid' },
          awayTeam: { slug: 'sevilla', name: 'Sevilla' },
        },
        {
          slug: 'match-2',
          status: 'scheduled',
          kickoffAt: '2026-08-27T19:00:00.000Z',
          lastUpdatedAt: '2026-08-21T10:00:00.000Z',
          homeTeam: { slug: 'real-madrid', name: 'Real Madrid' },
          awayTeam: { slug: 'valencia', name: 'Valencia' },
        },
      ],
      meta: {},
    }),
  });

  const controller = new SitemapController({} as any, {} as any, undefined, footballQueryService);
  const { req, res, getSentXml } = fakeReqRes();
  await controller.getFootballSitemap(req, res, (() => {}) as any);

  const xml = getSentXml();
  const occurrences = xml.match(/\/deportes\/futbol\/equipos\/real-madrid</g) || [];
  assert.equal(occurrences.length, 0, 'provider-only team pages must remain quarantined');
});

test('sitemap-football.xml degrades gracefully when the football query service is absent', async () => {
  invalidateSitemapCache();
  const controller = new SitemapController({} as any, {} as any, undefined, undefined);
  const { req, res, getSentXml, getStatusCode } = fakeReqRes();
  await controller.getFootballSitemap(req, res, (() => {}) as any);

  assert.equal(getStatusCode(), 200);
  assert.match(getSentXml(), /<urlset/);
  assert.doesNotMatch(getSentXml(), /deportes\/futbol/);
});

test('sitemap-football.xml remains empty when the provider fails', async () => {
  invalidateSitemapCache();
  const footballQueryService = fakeFootballQueryService({
    getCompetitions: async () => {
      throw new Error('provider down');
    },
    getMatches: async () => ({
      matches: [
        {
          slug: 'match-1',
          status: 'scheduled',
          kickoffAt: '2026-08-21T19:00:00.000Z',
          lastUpdatedAt: '2026-08-21T10:00:00.000Z',
          homeTeam: { slug: 'real-madrid', name: 'Real Madrid' },
          awayTeam: { slug: 'sevilla', name: 'Sevilla' },
        },
      ],
      meta: {},
    }),
  });

  const controller = new SitemapController({} as any, {} as any, undefined, footballQueryService);
  const { req, res, getSentXml, getStatusCode } = fakeReqRes();
  await controller.getFootballSitemap(req, res, (() => {}) as any);

  assert.equal(getStatusCode(), 200);
  assert.doesNotMatch(getSentXml(), /\/deportes\/futbol\/partido\/match-1/);
});

test('sitemap index excludes quarantined provider-only child sitemaps', async () => {
  invalidateSitemapCache();
  const controller = new SitemapController({} as any, {} as any, {} as any, fakeFootballQueryService());
  const { req, res, getSentXml } = fakeReqRes();
  // The index reads each child for its lastmod: keep the blog child off the (absent) database.
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) });
  try {
    await controller.getSitemapIndex(req, res, (() => {}) as any);
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
  }

  assert.doesNotMatch(getSentXml(), /sitemap-streaming\.xml/);
  assert.doesNotMatch(getSentXml(), /sitemap-football\.xml/);
});

test('sitemap-streaming.xml is a non-empty valid urlset', async () => {
  invalidateSitemapCache();
  const controller = new SitemapController({} as any, {} as any);
  const { req, res, getSentXml, getStatusCode } = fakeReqRes();

  await controller.getStreamingSitemap(req, res, (() => {}) as any);

  const xml = getSentXml();
  assert.equal(getStatusCode(), 200);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal((xml.match(/<url>/g) || []).length, 4);
  assert.match(xml, /<loc>https:\/\/guiaprogramaciontv\.com\/plataformas<\/loc>/);
});

test('static sitemap excludes volatile trends until the page has an indexable quality signal', async () => {
  invalidateSitemapCache();
  const controller = new SitemapController({} as any, {} as any);
  const { req, res, getSentXml } = fakeReqRes();

  await controller.getStaticSitemap(req, res, (() => {}) as any);

  assert.doesNotMatch(getSentXml(), /<loc>[^<]*\/tendencias<\/loc>/);
});

test('sitemap-programs.xml only queries the same today/tomorrow window the slug resolver supports', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood(); // the programmes child serves its last good copy while rebuilding
  const requestedDates: string[] = [];
  const programRepository = {
    findByDate: async (date: string) => {
      requestedDates.push(date);
      return [{
        title: `Programa ${requestedDates.length}`,
        tmdbId: requestedDates.length,
        startTime: new Date(),
      }];
    },
  } as any;
  const controller = new SitemapController({} as any, programRepository);
  const { req, res, getSentXml } = fakeReqRes();

  await controller.getProgramsSitemap(req, res, (() => {}) as any);

  assert.equal(requestedDates.length, 2, 'yesterday must not be queried for sitemap-only URLs');
  assert.match(getSentXml(), /\/programas\/programa-1/);
  assert.match(getSentXml(), /\/programas\/programa-2/);
});

test('sitemap-programs.xml uses the public TV read model instead of repository-only rows', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const programRepository = {
    findByDate: async () => [{
      title: 'Raw programme that cannot resolve',
      tmdbId: 999,
      startTime: new Date('2026-08-31T20:00:00.000Z'),
    }],
  } as any;
  const tvReadQueryService = {
    getChannels: async () => ({ channels: [], meta: {} }),
    getIndexableProgramSitemapRows: async (dates: string[]) => {
      assert.equal(dates.length, 3, "lookback start, today, tomorrow");
      return [
        {
          title: 'Resolvable programme',
          start: '2026-08-31T21:00:00.000Z',
        },
        {
          title: 'El último pase',
          start: '2026-08-31T22:00:00.000Z',
        },
      ];
    },
  } as any;
  const controller = new SitemapController(
    {} as any,
    programRepository,
    undefined,
    undefined,
    tvReadQueryService
  );
  const { req, res, getSentXml } = fakeReqRes();

  await controller.getProgramsSitemap(req, res, (() => {}) as any);

  assert.match(getSentXml(), /\/programas\/resolvable-programme/);
  // M09-B: the canonical programme slug folds accents.
  assert.match(getSentXml(), /\/programas\/el-ultimo-pase/);
  assert.doesNotMatch(getSentXml(), /\/programas\/el-ltimo-pase/);
  assert.doesNotMatch(getSentXml(), /raw-programme-that-cannot-resolve/);
});

test('M09-B: with the programme policy applied only standalone pages stay in the sitemap (canary: only its cohort)', async () => {
  const rows = [
    ...Array.from({ length: 300 }, (_, i) => ({ title: `Programa ${i}`, start: '2026-08-31T21:00:00.000Z' })),
    { title: 'Desmontando la ciudad', start: '2026-08-31T21:00:00.000Z' },
    { title: 'Ruta 66 T1 E2', start: '2026-08-31T21:00:00.000Z' },
  ];
  const tvReadQueryService = { getChannels: async () => ({ channels: [], meta: {} }), getIndexableProgramSitemapRows: async () => rows } as any;
  const dispositions: Record<string, 'standalone' | 'episode'> = { 'desmontando-la-ciudad': 'standalone', 'ruta-66-t1-e2': 'episode' };
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService, async (slug) => dispositions[slug] ?? 'work');
  const build = async (env: Record<string, string | undefined>) => {
    const saved = { p: process.env.PROGRAMME_SEO_POLICY, c: process.env.PROGRAMME_SEO_CANARY_PERCENT };
    Object.assign(process.env, env);
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
    try {
      invalidateSitemapCache();
      clearSitemapLastGood();
      const { req, res, getSentXml } = fakeReqRes();
      await controller.getProgramsSitemap(req, res, (() => {}) as any);
      return getSentXml();
    } finally {
      for (const [k, v] of [['PROGRAMME_SEO_POLICY', saved.p], ['PROGRAMME_SEO_CANARY_PERCENT', saved.c]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      invalidateSitemapCache();
      clearSitemapLastGood();
    }
  };
  const count = (xml: string) => (xml.match(/<url>/g) || []).length;
  assert.equal(count(await build({ PROGRAMME_SEO_POLICY: undefined })), 302, 'off: every resolvable page, as before');
  const on = await build({ PROGRAMME_SEO_POLICY: 'on' });
  assert.equal(count(on), 1);
  assert.match(on, /\/programas\/desmontando-la-ciudad</);
  assert.match(on, /^<\?xml[\s\S]*<urlset[\s\S]*<\/urlset>/);
  const canary = count(await build({ PROGRAMME_SEO_POLICY: 'canary', PROGRAMME_SEO_CANARY_PERCENT: '10' }));
  assert.ok(canary > 240 && canary < 295, `10% canary removes ~10%: ${canary}`);
  assert.equal(count(await build({ PROGRAMME_SEO_POLICY: 'canary', PROGRAMME_SEO_CANARY_PERCENT: '0' })), 302, 'invalid percent = off');
});

test('M09: sitemap-programs.xml lists only slugs the /programas/:slug resolver answers, and a lookup failure is not cached', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const tvReadQueryService = {
    getChannels: async () => ({ channels: [], meta: {} }),
    getIndexableProgramSitemapRows: async () => [
      { title: 'Resolvable', start: '2026-08-31T21:00:00.000Z' },
      { title: 'Bonanza', start: '2026-08-31T21:00:00.000Z' },
      { title: 'Sentimos las molestias T2 E1', start: '2026-08-31T21:00:00.000Z' },
    ],
  } as any;
  const asked: string[] = [];
  let failing = false;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService,
    async (slug) => { asked.push(slug); if (failing) throw new Error('db down'); return slug === 'resolvable' ? 'standalone' : null; });

  const first = fakeReqRes();
  await controller.getProgramsSitemap(first.req, first.res, (() => {}) as any);
  assert.deepEqual([...asked].sort(), ['bonanza', 'resolvable', 'sentimos-las-molestias-t2-e1']);
  assert.match(first.getSentXml(), /\/programas\/resolvable</);
  assert.doesNotMatch(first.getSentXml(), /bonanza|sentimos/);

  invalidateSitemapCache();
  clearSitemapLastGood(); // no previous build to fall back to
  failing = true;
  let error: unknown;
  await controller.getProgramsSitemap(first.req, first.res, ((e: unknown) => { error = e; }) as any);
  assert.ok(error, 'an outage must surface as an error, not as a truncated sitemap');
});

test('M09: a failing rebuild serves the last good sitemap, retries later, and stops the other workers', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const rows = Array.from({ length: 200 }, (_, i) => ({ title: `Programa ${i}`, start: '2026-08-31T21:00:00.000Z' }));
  const tvReadQueryService = { getChannels: async () => ({ channels: [], meta: {} }), getIndexableProgramSitemapRows: async () => rows } as any;
  let calls = 0;
  let failing = false;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService,
    async () => { calls++; await new Promise((r) => setImmediate(r)); if (failing) throw new Error('db down'); return 'standalone'; });

  const ok = fakeReqRes();
  await controller.getProgramsSitemap(ok.req, ok.res, (() => {}) as any);
  const good = ok.getSentXml();
  assert.equal((good.match(/<url>/g) || []).length, 200);

  invalidateSitemapCache(); // an EPG rebuild: the cache is dropped, the last good build is kept
  failing = true;
  calls = 0;
  const stale = fakeReqRes();
  let error: unknown;
  await controller.getProgramsSitemap(stale.req, stale.res, ((e: unknown) => { error = e; }) as any);
  assert.equal(error, undefined);
  assert.equal(stale.getSentXml(), good, 'stale XML instead of a 5xx');
  assert.ok(calls <= 16, `workers stopped after the first failure (${calls} of 200 lookups ran)`);

  const before = calls;
  await controller.getProgramsSitemap(stale.req, stale.res, (() => {}) as any);
  assert.equal(calls, before, 'the stale answer is cached briefly: no rebuild on the next request');
});

test('M09/M11-G: sitemap index lastmod is the newest lastmod inside each child, never invented', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  let posts: unknown[] = [
    { slug: 'vieja', updatedAt: new Date('2026-10-19T10:00:00Z'), categories: [] },
    { slug: 'nueva', updatedAt: new Date('2026-10-27T23:00:00Z'), categories: [] },
  ];
  (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => posts }) }) });
  const index = async () => {
    const { req, res, getSentXml } = fakeReqRes();
    await new SitemapController({} as any, {} as any).getSitemapIndex(req, res, (() => {}) as any);
    return getSentXml();
  };
  try {
    const xml = await index();
    assert.match(xml, /sitemap-blog\.xml<\/loc>\s*<lastmod>2026-10-27<\/lastmod>/);
    // Schedule-driven children would claim "today" every day: no lastmod rather than an inaccurate one.
    for (const child of ['static', 'channels', 'programs']) assert.match(xml, new RegExp(`<sitemap>\\s*<loc>[^<]+sitemap-${child}\\.xml</loc>\\s*</sitemap>`));

    // A guide publish invalidates only blog + index; the next index read carries the new date.
    posts = [...posts, { slug: 'hoy', updatedAt: new Date('2026-10-28T10:40:00Z'), categories: [] }];
    assert.match(await index(), /sitemap-blog\.xml<\/loc>\s*<lastmod>2026-10-27<\/lastmod>/, 'cached until invalidated');
    invalidateSitemapCache(['blog', 'index']);
    assert.match(await index(), /sitemap-blog\.xml<\/loc>\s*<lastmod>2026-10-28<\/lastmod>/);

    // A build already running when a guide goes live answers its request but is not cached over the new state.
    invalidateSitemapCache();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const before = posts.filter((p: any) => p.slug !== 'hoy');
    (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => { await gate; return before; } }) }) });
    const slow = index();
    await new Promise((r) => setTimeout(r, 5));
    invalidateSitemapCache(['blog', 'index']); // 'hoy' goes live while the slow build still reads the old list
    release();
    assert.match(await slow, /sitemap-blog\.xml<\/loc>\s*<lastmod>2026-10-27<\/lastmod>/);
    (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => posts }) }) });
    assert.match(await index(), /sitemap-blog\.xml<\/loc>\s*<lastmod>2026-10-28<\/lastmod>/, 'the stale build was not cached');
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
  }
});

test('sitemap-blog.xml excludes categories with fewer than three approved posts', async () => {
  invalidateSitemapCache();
  const originalFind = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel.find;
  const posts = [
    { slug: 'uno', categories: [{ slug: 'sparse' }, { slug: 'enough' }] },
    { slug: 'dos', categories: [{ slug: 'enough' }] },
    { slug: 'tres', categories: [{ slug: 'enough' }] },
  ];
  (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel.find = (() => ({
    select: () => ({ lean: () => ({ exec: async () => posts }) }),
  })) as any;
  try {
    const controller = new SitemapController({} as any, {} as any);
    const { req, res, getSentXml } = fakeReqRes();
    await controller.getBlogSitemap(req, res, (() => {}) as any);
    assert.match(getSentXml(), /\/guias\/categoria\/enough/);
    assert.doesNotMatch(getSentXml(), /\/guias\/categoria\/sparse/);
  } finally {
    (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel.find = originalFind;
  }
});

test('sitemap-channels.xml excludes channels without a resolvable schedule', async () => {
  invalidateSitemapCache();
  const tvReadQueryService = {
    getChannels: async () => ({
      channels: [{
        channel: {
          id: 'la-1',
          name: 'La 1',
          normalizedName: 'la_1',
          group: 'tdt',
        },
      }],
      meta: {},
    }),
  } as any;
  const controller = new SitemapController(
    {} as any,
    {} as any,
    undefined,
    undefined,
    tvReadQueryService
  );
  const { req, res, getSentXml } = fakeReqRes();

  await controller.getChannelsSitemap(req, res, (() => {}) as any);

  assert.match(getSentXml(), /\/canales\/la-1</);
  assert.doesNotMatch(getSentXml(), /\/canales\/canal[-_]vacio/);
});

test('F3: sitemap-channels.xml lists Spanish-market channels with a real schedule, and no second feeds or duplicates', async () => {
  invalidateSitemapCache();
  const entry = (id: string, name: string, group: string, scope: string, total: number) =>
    ({ channel: { id, name, normalizedName: id, group, market: { scope } }, counts: { total, live: 0, tonight: 0 } });
  const channels = [
    entry('la_1', 'La 1', 'tdt', 'national_tdt', 5),
    entry('ib3', 'IB3', 'autonomico', 'regional', 5),
    entry('teledeporte', 'Teledeporte', 'deporte', 'national_tdt', 11),
    entry('axn', 'AXN', 'cable', 'spanish_pay', 12),
    entry('el_toro_tv', 'El Toro TV', 'online', 'spanish_ott', 16),
    entry('m_laligatv_3', 'M+ LaLigaTV 3', 'deporte', 'spanish_pay', 11),
    entry('dmax_tv', 'DMax.TV', 'online', 'spanish_ott', 35),
    entry('la1_cat', 'La1_CAT', 'online', 'national_tdt', 35),
    entry('tnt', 'TNT', 'online', 'spanish_pay', 33),
    entry('cnn', 'CNN', 'online', 'foreign', 40),
    entry('popular', 'Popular', 'online', 'local', 40),
  ];
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, { getChannels: async () => ({ channels, meta: {} }) } as any);
  const { req, res, getSentXml } = fakeReqRes();

  await controller.getChannelsSitemap(req, res, assert.fail as any);

  assert.deepEqual([...getSentXml().matchAll(/\/canales\/([^<]+)</g)].map((m) => m[1]), ['la-1', 'ib3', 'teledeporte', 'axn', 'el-toro-tv']);
});

test('sitemap-blog.xml lists the rankings hub only when a ranking post is published', async () => {
  invalidateSitemapCache();
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  const run = async (posts: unknown[]) => {
    invalidateSitemapCache();
    (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => posts }) }) });
    const controller = new SitemapController({} as any, {} as any);
    const { req, res, getSentXml } = fakeReqRes();
    await controller.getBlogSitemap(req, res, (() => {}) as any);
    return getSentXml();
  };
  try {
    assert.doesNotMatch(await run([{ slug: 'a', contentType: 'guide', categories: [] }]), /guias\/rankings/);
    assert.match(await run([{ slug: 'b', contentType: 'ranking', categories: [] }]), /guias\/rankings/);
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
  }
});

// Phase 1 TS-13: lastmod carried the airing start (tomorrow's airings => future dates) and "today" on every static page.
test('sitemap lastmod is a real change date: never in the future, absent when unknown', async () => {
  invalidateSitemapCache();
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const tvReadQueryService = {
    getChannels: async () => ({ channels: [], meta: {} }),
    getIndexableProgramSitemapRows: async () => [
      { title: 'Mañana estreno', start: tomorrow, updatedAt: '2026-10-18T09:00:00.000Z' },
      { title: 'Mañana estreno', start: tomorrow, updatedAt: '2026-10-19T09:00:00.000Z' },
      { title: 'Reloj adelantado', start: tomorrow, updatedAt: tomorrow },
      { title: 'Sin fecha de cambio', start: tomorrow },
    ],
  } as any;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService);
  const programs = fakeReqRes();
  await controller.getProgramsSitemap(programs.req, programs.res, (() => {}) as any);
  const xml = programs.getSentXml();
  const entry = (slug: string) => new RegExp(`/programas/${slug}</loc>\\n(\\s*<lastmod>([^<]+)</lastmod>)?`).exec(xml);
  assert.equal(entry('manana-estreno')?.[2], '2026-10-19', 'newest change among the rows of that page');
  assert.equal(entry('reloj-adelantado')?.[2], today, 'a future change time is clamped to today');
  assert.equal(entry('sin-fecha-de-cambio')?.[1], undefined, 'unknown change time: no lastmod');
  assert.equal(xml.match(/\/programas\/manana-estreno</g)?.length, 1);

  invalidateSitemapCache();
  const statics = fakeReqRes();
  await controller.getStaticSitemap(statics.req, statics.res, (() => {}) as any);
  const staticXml = statics.getSentXml();
  assert.match(staticXml, /\/programacion-tv\/en-directo<\/loc>\n\s*<lastmod>/, 'schedule pages change daily');
  assert.match(staticXml, /\/avisolegal<\/loc>\n\s*<changefreq>/, 'stable pages carry no lastmod');
  for (const [, date] of staticXml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) assert.ok(date <= today, date);
});

test('sitemap-blog.xml dates listings by their newest post and leaves out the redirected rankings category', async () => {
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  const ranking = (slug: string, updatedAt: string) => ({ slug, contentType: 'ranking', updatedAt: new Date(updatedAt), categories: [{ slug: 'rankings' }] });
  (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => [
    ranking('a', '2026-10-01T10:00:00Z'), ranking('b', '2026-10-15T10:00:00Z'), ranking('c', '2026-10-05T10:00:00Z'),
  ] }) }) });
  try {
    invalidateSitemapCache();
    const controller = new SitemapController({} as any, {} as any);
    const { req, res, getSentXml } = fakeReqRes();
    await controller.getBlogSitemap(req, res, (() => {}) as any);
    assert.match(getSentXml(), /\/guias\/rankings<\/loc>\n\s*<lastmod>2026-10-15<\/lastmod>/);
    assert.doesNotMatch(getSentXml(), /\/guias\/categoria\/rankings/);
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
  }
});


test('M09-C: indexable work pages get their own child, listed in the index only when it has URLs', async () => {
  const tvReadQueryService = { getChannels: async () => ({ channels: [], meta: {} }), getIndexableProgramSitemapRows: async () => [] } as any;
  const xmlOf = async (controller: SitemapController, call: 'getWorksSitemap' | 'getSitemapIndex') => {
    const { req, res, getSentXml } = fakeReqRes();
    await controller[call](req, res, (() => {}) as any);
    return getSentXml();
  };
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) });
  try {
    invalidateSitemapCache();
    clearSitemapLastGood();
    const off = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService, async () => null, async () => []);
    assert.doesNotMatch(await xmlOf(off, 'getSitemapIndex'), /sitemap-works/);
    invalidateSitemapCache();
    const on = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService, async () => null, async () => [
      { path: '/peliculas/cenicienta', lastChanged: new Date('2026-11-20T20:00:00Z') }, { path: '/series/la-promesa', lastChanged: new Date('2026-10-01T00:00:00Z') },
    ]);
    const works = await xmlOf(on, 'getWorksSitemap');
    assert.match(works, /\/peliculas\/cenicienta<\/loc>\s*<lastmod>2026-11-20<\/lastmod>/);
    assert.match(works, /\/series\/la-promesa<\/loc>\s*<lastmod>2026-10-01<\/lastmod>/);
    assert.match(await xmlOf(on, 'getSitemapIndex'), /<loc>https:\/\/guiaprogramaciontv\.com\/sitemap-works\.xml<\/loc>/);
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
    clearSitemapLastGood();
  }
});

test('M09-C: a failed works build fails the index instead of caching it without the works child', async () => {
  const tvReadQueryService = { getChannels: async () => ({ channels: [], meta: {} }), getIndexableProgramSitemapRows: async () => [] } as any;
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  (Model as any).find = () => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) });
  try {
    invalidateSitemapCache();
    clearSitemapLastGood();
    const failing = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService, async () => null, async () => { throw new Error('mongo down'); });
    const { req, res, getSentXml } = fakeReqRes();
    let failed: unknown;
    await failing.getSitemapIndex(req, res, ((e: unknown) => { failed = e; }) as any);
    assert.ok(failed instanceof Error);
    assert.equal(getSentXml(), '');
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
    clearSitemapLastGood();
  }
});

test('sitemap-programs.xml answers its last good copy at once while a slow rebuild runs (no crawler 504)', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  let rows: () => Promise<Array<{ title: string; start: string }>> = async () => [{ title: 'Primera build', start: '2026-08-31T21:00:00.000Z' }];
  const tvReadQueryService = {
    getChannels: async () => ({ channels: [], meta: {} }),
    getIndexableProgramSitemapRows: () => rows(),
  } as any;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService);
  const first = fakeReqRes();
  await controller.getProgramsSitemap(first.req, first.res, (() => {}) as any);
  assert.match(first.getSentXml(), /\/programas\/primera-build/);

  invalidateSitemapCache(); // an EPG precompute
  rows = () => new Promise(() => undefined); // a rebuild that would outlast the CDN timeout
  const second = fakeReqRes();
  await controller.getProgramsSitemap(second.req, second.res, (() => {}) as any);

  assert.match(second.getSentXml(), /\/programas\/primera-build/);
});

test('sitemap-programs.xml keeps a build that finished after an EPG invalidation as its stale copy', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  let release!: () => void;
  let rows: () => Promise<Array<{ title: string; start: string }>> = () => new Promise((resolve) => {
    release = () => resolve([{ title: 'Build invalidada', start: '2026-08-31T21:00:00.000Z' }]);
  });
  const tvReadQueryService = {
    getChannels: async () => ({ channels: [], meta: {} }),
    getIndexableProgramSitemapRows: () => rows(),
  } as any;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, tvReadQueryService);
  const first = fakeReqRes();
  const pending = controller.getProgramsSitemap(first.req, first.res, (() => {}) as any);
  await new Promise((resolve) => setImmediate(resolve));
  invalidateSitemapCache(); // a precompute lands while the slow build runs
  release();
  await pending;

  rows = () => new Promise(() => undefined);
  const second = fakeReqRes();
  await controller.getProgramsSitemap(second.req, second.res, (() => {}) as any);

  assert.match(second.getSentXml(), /\/programas\/build-invalidada/);
});

test('E2: sitemap-blog.xml asks only for public guides that are not noindex', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const Model = (await import('../../infrastructure/database/models/BlogPost.model')).BlogPostModel;
  const originalFind = Model.find;
  let filter: Record<string, unknown> = {};
  (Model as any).find = (f: Record<string, unknown>) => {
    filter = f;
    return { select: () => ({ lean: () => ({ exec: async () => [{ slug: 'formula-1-en-television', updatedAt: new Date('2026-12-01T10:00:00Z'), categories: [] }] }) }) };
  };
  try {
    const { req, res, getSentXml } = fakeReqRes();
    await new SitemapController({} as any, {} as any).getBlogSitemap(req, res, (() => {}) as any);
    assert.deepEqual(filter, { status: 'publish', reviewState: 'approved', 'seo.noindex': { $ne: true } });
    assert.match(getSentXml(), /\/guias\/formula-1-en-television</);
  } finally {
    (Model as any).find = originalFind;
    invalidateSitemapCache();
  }
});

test('F1: the sitemap lists the tonight pages that exist today, dated with the day', async () => {
  invalidateSitemapCache();
  clearSitemapLastGood();
  const tonightService = {
    tonight: async () => ({ date: '', channels: [{ path: '/canales/la-1', scope: 'national' }, { path: '/canales/telemadrid', scope: 'regional' }] }),
    films: async () => ({ films: [{}] }),
    filmDates: async () => ['2026-12-10', '2026-12-11'],
  } as any;
  const controller = new SitemapController({} as any, {} as any, undefined, undefined, { getChannels: async () => ({ channels: [] }) } as any,
    undefined, undefined, undefined, undefined, tonightService);
  const [statics, channels] = [fakeReqRes(), fakeReqRes()];

  await controller.getStaticSitemap(statics.req, statics.res, assert.fail as any);
  await controller.getChannelsSitemap(channels.req, channels.res, assert.fail as any);

  for (const path of ['esta-noche', 'peliculas/esta-noche', 'peliculas/2026-12-10', 'peliculas/2026-12-11']) {
    const entry = statics.getSentXml().split('<url>').find((url) => url.includes(`/programacion-tv/${path}</loc>`));
    assert.match(entry ?? '', /<lastmod>20[0-9-]{8}</, path);
  }
  assert.match(channels.getSentXml(), /\/canales\/la-1\/esta-noche<\/loc>/);
  assert.doesNotMatch(channels.getSentXml(), /telemadrid/);
  invalidateSitemapCache();
});

test('F1: without films tonight the films page is not listed; a schedule failure keeps the other static pages', async () => {
  const sitemap = async (tonightService: any) => {
    invalidateSitemapCache();
    clearSitemapLastGood();
    const { req, res, getSentXml } = fakeReqRes();
    await new SitemapController({} as any, {} as any, undefined, undefined, undefined, undefined, undefined, undefined, undefined, tonightService)
      .getStaticSitemap(req, res, assert.fail as any);
    return getSentXml();
  };

  const noFilms = await sitemap({ tonight: async () => ({ channels: [{}] }), films: async () => null, filmDates: async () => [] });
  const outage = await sitemap({ tonight: async () => { throw new Error('no schedule'); }, films: async () => null, filmDates: async () => [] });

  assert.match(noFilms, /\/programacion-tv\/esta-noche</);
  assert.doesNotMatch(noFilms, /peliculas\/esta-noche/);
  assert.doesNotMatch(outage, /esta-noche/);
  assert.match(outage, /\/canales</);

  invalidateSitemapCache();
  const { req, res, getSentXml } = fakeReqRes();
  const directory = { getChannels: async () => ({ channels: [{ channel: { id: 'la_1', normalizedName: 'la_1', name: 'La 1', group: 'tdt' } }] }) } as any;
  await new SitemapController({} as any, {} as any, undefined, undefined, directory, undefined, undefined, undefined, undefined,
    { tonight: async () => { throw new Error('no schedule'); } } as any).getChannelsSitemap(req, res, assert.fail as any);
  assert.match(getSentXml(), /\/canales\/la-1</);
  invalidateSitemapCache();
});
