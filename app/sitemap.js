import { db as supabase, DbUnavailableError } from '../lib/db';
import { COUNTY_INDEX_MIN } from '../lib/county';
import { TOWN_INDEX_MIN, isTownName } from '../lib/town';
import { countyListed, townListed, highwayListed, nationalListed } from '../lib/listingIndex';

const BASE = 'https://openroadguide.com';

// Regenerate the sitemap at most once a day (ISR) rather than baking it once at
// build time. Marker prose lands in Supabase continuously as the writing
// campaign rolls, and every content table grows between deploys; without this,
// newly described markers and new POIs/stories stay out of the sitemap until the
// next manual deploy. A daily rebuild keeps discovery current on its own — the
// pages themselves already resolve the moment their prose exists.
export const revalidate = 21600;

// PostgREST returns at most 1000 rows per request. Content tables are
// already past that in aggregate (described markers alone will be), so every
// fetch pages until it comes up short.
const PAGE = 1000;

// Pull every matching row for a table, paging past the row cap. A failed read
// throws. The old version fell back to an empty list, so a slow database
// produced a sitemap with only the 9 static pages, and that is what Google
// read on Nov 28 (it counted 9 URLs instead of ~30,000). Throwing makes Next
// keep serving the last complete sitemap instead.
async function fetchAll(table, columns, applyFilters) {
  const rows = [];
  {
    for (let from = 0; ; from += PAGE) {
      let query = supabase
        .from(table)
        .select(columns)
        // A fixed order keeps pages from overlapping or skipping rows.
        .order('slug', { ascending: true })
        .range(from, from + PAGE - 1);
      if (applyFilters) query = applyFilters(query);
      const { data, error } = await query;
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
  }
  return rows;
}

const published = (q) => q.eq('published', true);

// Places and stories marked noindex are left out: the sitemap should only
// list pages we want search engines to index.
const publishedIndexable = (q) => q.eq('published', true).eq('noindex', false);

// Only described markers have pages — the quality bar is the point. Their date
// is article_updated_at, set when a marker's own page text last changed.
// has_page (a generated column) replaces the description <> '' test, which
// read every long description and was one of the slow scans.
const describedMarkers = (q) =>
  q
    .not('slug', 'is', null)
    .eq('has_page', true)
    // Markers hidden from search engines are not listed.
    .eq('noindex', false)
    // Parked markers were taken off the site; keep them out of the sitemap.
    .or('parked.is.null,parked.eq.false');

// Only tags with editorial prose get sitemap entries — that's the ≥5-item set
// we've written; blank tags stay out until they earn a description.
const describedTags = (q) =>
  q
    .not('slug', 'is', null)
    .not('description', 'is', null)
    .neq('description', '');

export default async function sitemap() {
  // lastModified is given only where the database knows when the page's own
  // content changed. A page without a true date gets none: stamping every
  // rebuild with today's date told search engines that nothing dated here
  // could be trusted.
  const dated = (value) => (value ? { lastModified: new Date(value) } : {});

  const staticPages = [
    { url: `${BASE}`, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${BASE}/explore`, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/routes`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/regions`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/stories`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/markers`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE}/plan`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/about`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${BASE}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
  ];

  const [pois, stories, routes, regions, states, markers, tags, itineraries, trails] = await Promise.all([
    fetchAll('pois', 'slug, updated_at', publishedIndexable),
    fetchAll('stories', 'slug, updated_at', publishedIndexable),
    fetchAll('routes', 'slug, updated_at', published),
    fetchAll('regions', 'slug, updated_at', published),
    fetchAll('states', 'slug, updated_at', published),
    fetchAll('markers', 'slug, updated_at:article_updated_at', describedMarkers),
    fetchAll('tags', 'slug, updated_at', describedTags),
    fetchAll('itineraries', 'slug, updated_at', published),
    fetchAll('trails', 'slug, updated_at', published),
  ]);

  // County pages with at least COUNTY_INDEX_MIN pages of their own to point
  // to (the same rule that sets them to index in their own metadata).
  let counties = [];
  for (let attempt = 0; attempt < 3 && counties.length === 0; attempt++) {
    const { data, error } = await supabase.rpc('county_directory');
    if (error) {
      console.error('sitemap: failed to load counties:', error.message || error);
      if (attempt === 2) throw new DbUnavailableError('sitemap counties', error);
      continue;
    }
    counties = (Array.isArray(data) ? data : []).filter(
      (c) => Number(c[5]) + Number(c[6]) >= COUNTY_INDEX_MIN && countyListed(c[1], c[3])
    );
  }

  // Along the Way: highway segments flagged indexable when their lines were
  // loaded (ALONG_INDEX_MIN in lib/along.js), and each highway with one.
  let alongSegs = [];
  for (let attempt = 0; attempt < 3 && alongSegs.length === 0; attempt++) {
    const { data, error } = await supabase.rpc('highway_directory');
    if (error) {
      console.error('sitemap: failed to load highways:', error.message || error);
      if (attempt === 2) throw new DbUnavailableError('sitemap highways', error);
      continue;
    }
    alongSegs = (Array.isArray(data) ? data : []).filter((s) => s.indexable);
    if (!data || data.length === 0) break;
  }
  // Of the state pages, only the ones search engines may index.
  const { data: guides, error: guideError } = await supabase
    .from('highway_guides')
    .select('highway_slug, state_slug, updated_at')
    .eq('published', true);
  if (guideError) throw new DbUnavailableError('sitemap highway guides', guideError);
  const guided = new Map((guides || []).map((g) => [`${g.highway_slug}/${g.state_slug}`, g.updated_at]));
  const listedSegs = alongSegs.filter((s) =>
    highwayListed(s.highway_slug, s.state_slug, guided.has(`${s.highway_slug}/${s.state_slug}`))
  );

  // Highway pages for the whole road (no state): a guide, or an earned click.
  const alongHighways = [...new Set(alongSegs.map((s) => s.highway_slug))].filter((h) =>
    nationalListed(h, guided.has(`${h}/`))
  );

  // Town pages with a written guide, plus the listed ones with at least
  // TOWN_INDEX_MIN stops (same rule as their metadata).
  const { data: townGuides, error: townGuideError } = await supabase.from('page_intros').select('slug').eq('kind', 'town').limit(1000);
  if (townGuideError) console.error('sitemap: failed to load town guides:', townGuideError.message || townGuideError);
  const guidedTowns = new Set((townGuides || []).map((r) => r.slug));
  let towns = [];
  for (let attempt = 0; attempt < 3 && towns.length === 0; attempt++) {
    const { data, error } = await supabase.rpc('town_directory');
    if (error) {
      console.error('sitemap: failed to load towns:', error.message || error);
      if (attempt === 2) throw new DbUnavailableError('sitemap towns', error);
      continue;
    }
    towns = (Array.isArray(data) ? data : []).filter(
      (t) =>
        isTownName(t.town) &&
        (guidedTowns.has(`${t.state_slug}/${t.town_slug}`) ||
          (t.places + t.told >= TOWN_INDEX_MIN && townListed(t.state_slug, t.town_slug)))
    );
    if (!data || data.length === 0) break;
  }

  // State hubs live at the top level (/utah, /nevada). High priority — they're
  // the front door for each state.
  const stateHubs = states
    .filter((row) => row.slug)
    .map((row) => ({
      url: `${BASE}/${row.slug}`,
      ...dated(row.updated_at),
      changeFrequency: 'weekly',
      priority: 0.9,
    }));

  const toEntry = (prefix, priority, changeFrequency) => (row) => ({
    url: `${BASE}/${prefix}/${row.slug}`,
    ...dated(row.updated_at),
    changeFrequency,
    priority,
  });

  return [
    ...staticPages,
    ...stateHubs,
    ...itineraries.filter((r) => r.slug).map(toEntry('itinerary', 0.8, 'monthly')),
    ...trails.filter((r) => r.slug).map(toEntry('trail', 0.8, 'monthly')),
    ...pois.filter((r) => r.slug).map(toEntry('poi', 0.7, 'monthly')),
    ...routes.filter((r) => r.slug).map(toEntry('route', 0.7, 'monthly')),
    ...regions.filter((r) => r.slug).map(toEntry('region', 0.7, 'monthly')),
    ...stories.filter((r) => r.slug).map(toEntry('story', 0.6, 'monthly')),
    ...counties.map((c) => ({
      url: `${BASE}/county/${c[1]}/${c[3]}`,
      changeFrequency: 'weekly',
      priority: 0.6,
    })),
    ...(alongSegs.length ? [{ url: `${BASE}/along`, changeFrequency: 'weekly', priority: 0.8 }] : []),
    ...alongHighways.map((h) => ({ url: `${BASE}/along/${h}`, ...dated(guided.get(`${h}/`)), changeFrequency: 'monthly', priority: 0.7 })),
    ...listedSegs.map((s) => ({
      url: `${BASE}/along/${s.highway_slug}/${s.state_slug}`,
      ...dated(guided.get(`${s.highway_slug}/${s.state_slug}`) || s.updated_at),
      changeFrequency: 'weekly',
      priority: 0.7,
    })),
    ...towns.map((t) => ({ url: `${BASE}/town/${t.state_slug}/${t.town_slug}`, changeFrequency: 'weekly', priority: 0.6 })),
    ...markers.filter((r) => r.slug).map(toEntry('marker', 0.6, 'yearly')),
    ...tags.filter((r) => r.slug).map(toEntry('tag', 0.5, 'monthly')),
  ];
}
