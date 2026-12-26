import Link from 'next/link';
import { db as supabase, need } from '../../../lib/db';
import MarkerMap from './MarkerMap';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { toPlainText } from '../../../lib/plainText';
import { hiddenMarkers, hiddenPlaces, placeSlugsIn } from '../../../lib/hiddenPlaces';
import ListenButton from '../../../components/ListenButton';
import InArticleAd from '../../../components/InArticleAd';
import { parseInlineLinks } from '../../../lib/parseInlineLinks';
import { countyHref, countyLabel } from '../../../lib/county';
import { sourceLabel } from '../../../lib/sources';
import { pageTitle } from '../../../lib/pageTitle';
import ProseBlocks from '../../../components/ProseBlocks';

// Render every marker page on demand (server-side) rather than statically at
// build time, matching the POI and route pages. Marker descriptions land in
// Supabase daily as the writing campaign rolls — a described marker's page
// exists the moment its prose does, with no deploy.
// Pages are built on a visitor's first request, then served from the cache
// and rebuilt in the background at most once a day, so a database edit
// shows up within a day with no deploy, and the database isn't asked
// again on every view.
export const revalidate = 86400;
export async function generateStaticParams() {
  return [];
}


const COLORS = {
  coral: '#FF6B6B',
  teal: '#4ECDC4',
  yellow: '#FFD93D',
  violet: '#9D4EDD',
  ink: '#1a1a2e',
  paper: '#FFF8F0',
  warmGray: '#666',
};

const BASE = 'https://openroadguide.com';

// Only markers that carry an editorial description get pages — the quality
// bar is the point. Everything else stays map-only.
// One read per page view: cache() shares the row between the page and its
// metadata instead of asking the database twice.
const MARKER_COLS =
  'id, name, slug, latitude, longitude, erected_by, year_erected, note, source, external_id, city, county, theme, commemorates, marker_type, source_url, hmdb_url, state, description, inscription, parked, facet, noindex, article, seo_title, seo_description';

const fetchMarkerBySlug = cache(async (slug) => {
  const data = need(await supabase
    .from('markers')
    .select(MARKER_COLS)
    .eq('slug', slug)
    .not('description', 'is', null)
    .neq('description', '')
    // Parked markers were taken off the site: they 404 like any missing page.
    .or('parked.is.null,parked.eq.false')
    .maybeSingle(), 'marker');

  return data || null;
});

function stateSlug(name) {
  return (name || '').toLowerCase().trim().replace(/\s+/g, '-');
}

// The display number comes from external_id ("ID|lat|lon"). The bare ID is
// not unique across markers, which is exactly why it's display-only.
function markerNumber(externalId) {
  const num = (externalId || '').split('|')[0];
  return num && /^\d+$/.test(num) ? num : null;
}

// Distance between two coordinates in miles (haversine) — close enough for
// "how far is the detour" purposes, which is all the nearby sections need.
function milesBetween(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtMiles(mi) {
  if (mi < 0.2) return 'steps away';
  if (mi < 10) return `${mi.toFixed(1)} mi`;
  return `${Math.round(mi)} mi`;
}

// The placement block is transcribed off the plaque and routinely ends in its
// own date — "…Squibob Chapter, E Clampus Vitus, May 3, 1986" — so appending
// year_erected printed the year twice. Print the year only when the placer
// line does not already state it, and never lead with a bare comma when there
// is no placer at all. The stored text is the bronze's own words and is not
// edited to suit this line.
function formatErected(erectedBy, yearErected) {
  const by = String(erectedBy || '')
    .trim()
    .replace(/[,;]+$/, '');
  const yr = String(yearErected || '').trim();

  if (!by) return yr ? `Erected ${yr}` : null;
  if (!yr) return `Erected by ${by}`;

  const alreadyStated =
    /^\d{3,4}$/.test(yr) && new RegExp(`(?:^|\\D)${yr}(?:\\D|$)`).test(by);

  return alreadyStated ? `Erected by ${by}` : `Erected by ${by}, ${yr}`;
}

// Build the search-result snippet from the editorial description without
// cutting a sentence in half. Google shows roughly 155-160 characters, so
// whole sentences are kept while they fit in 160 and fill at least 100;
// otherwise the text is cut at the last word break and closed with "...".
// (Previously a flat slice(0, 155), which ended snippets mid-word.)
function metaDescription(text, max = 160) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  // Split into sentences, then re-join any break that follows a title or an
  // initial ("Dr. W. Smith", "Ft. Worth", "U.S. Army"), which are not
  // sentence ends.
  const ABBREV = /(?:\b(?:Dr|Mr|Mrs|Ms|St|Ste|Ft|Mt|Capt|Gen|Col|Lt|Sgt|Maj|Rev|Gov|Sen|Rep|Jr|Sr|No|Co|Bros|Inc|vs)|\b[A-Z]|\b(?:[A-Z]\.)+[A-Z])\.$/;
  const sentences = [];
  for (const piece of clean.split(/(?<=[.!?])\s+/)) {
    const prev = sentences[sentences.length - 1];
    if (prev && ABBREV.test(prev)) sentences[sentences.length - 1] = `${prev} ${piece}`;
    else sentences.push(piece);
  }
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > max) break;
    out = next;
  }
  // Keep the whole-sentence version only if it fills most of the space;
  // a short opener ("That bank is gone.") alone makes a thin snippet.
  if (out.length >= 100) return out;
  const cut = clean.slice(0, max - 3);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[,;:—-]+$/, '')}...`;
}

// Server-rendered metadata: real per-marker <title>/<meta>/Open Graph tags
// and canonical, shipped in the initial HTML for crawlers.
export async function generateMetadata({ params }) {
  const { slug } = await params;

  const marker = await fetchMarkerBySlug(slug);

  if (!marker) {
    return { title: { absolute: 'Marker not found | Open Road Guide' } };
  }

  const title = pageTitle(
    marker.seo_title || `${marker.name}, ${marker.state} Historical Marker`
  );
  const description = marker.seo_description || metaDescription(toPlainText(marker.description));
  const url = `${BASE}/marker/${slug}`;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    // Quiet pages stay on the site and the map but out of search engines.
    robots: marker.noindex ? { index: false, follow: true } : undefined,
    openGraph: {
      title,
      description,
      type: 'article',
      url,
    },
  };
}

export default async function MarkerPage({ params }) {
  const { slug } = await params;

  const marker = await fetchMarkerBySlug(slug);

  // Undescribed or unknown slugs return a real 404 (not a soft 200): it keeps
  // map-only markers out of search indexes and tells crawlers the truth. The
  // branded screen is rendered by the site-wide app/not-found.js.
  if (!marker) {
    notFound();
  }

  const num = markerNumber(marker.external_id);
  const hasCoords =
    typeof marker.latitude === 'number' && typeof marker.longitude === 'number';
  const stSlug = stateSlug(marker.state);
  const cLabel = countyLabel(marker.county, marker.state);
  const cHref = countyHref(marker.state, marker.county);
  const locationBits = [marker.city, cLabel].filter(Boolean).join(', ');
  const erectedText = formatErected(marker.erected_by, marker.year_erected);

  // ---------- Nearby content ----------
  // A bounding box (~25 miles each way) narrows the candidates; exact
  // distances are computed here and the closest few win. Nearby markers link
  // only to markers that have pages of their own (described + slugged).
  let nearbyPois = [];
  let nearbyMarkers = [];

  if (hasCoords) {
    const dLat = 0.36;
    const dLng = 0.46;

    const [poiRes, markerRes] = await Promise.all([
      supabase
        .from('pois')
        .select('name, slug, category, tagline, latitude, longitude, noindex')
        .eq('published', true)
        .gte('latitude', marker.latitude - dLat)
        .lte('latitude', marker.latitude + dLat)
        .gte('longitude', marker.longitude - dLng)
        .lte('longitude', marker.longitude + dLng),
      // Indexed nearest-neighbour lookup (markers_near_point) instead of a
      // bounding-box scan; returns only markers that have pages.
      supabase.rpc('markers_near_point', {
        p_lat: marker.latitude,
        p_lng: marker.longitude,
        max_results: 4,
        exclude_slug: marker.slug,
      }),
    ]);

    const withMiles = (rows) =>
      (rows || [])
        .filter(
          (r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'
        )
        .map((r) => ({
          ...r,
          miles: milesBetween(
            marker.latitude,
            marker.longitude,
            r.latitude,
            r.longitude
          ),
        }))
        .sort((a, b) => a.miles - b.miles);

    nearbyPois = withMiles(need(poiRes, 'nearby places')).slice(0, 4);
    nearbyMarkers = withMiles(need(markerRes, 'nearby markers')).filter((r) => r.miles <= 30).slice(0, 4);
  }

  // Places linked in the text that are kept out of search results.
  const markersHidden = await hiddenMarkers(nearbyMarkers.map((m) => m.slug));
  const hidden = await hiddenPlaces(placeSlugsIn(marker.article, marker.description));

  // Split the editorial description into paragraphs, mirroring the POI and
  // story renderers.
  const descriptionBlocks = (marker.description || '')
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  // Some sites carry more than one plaque, and where they disagree we carry
  // every text rather than ranking them. Those inscriptions label each bronze
  // with a bracketed line of its own — "[Chimney Rock — the state plaque,
  // placed 1986]". Two or more such labels means the heading below has to be
  // plural. Deliberately keyed to labels naming a *plaque*, so that a single
  // monument transcribed face by face ("[front panel]", "[back panel]") stays
  // singular, which is correct: that is one plaque with two sides.
  const plaqueLabelCount = (
    (marker.inscription || '').match(/^\[[^\]]*plaque[^\]]*\]/gim) || []
  ).length;

  const inscriptionHeading =
    plaqueLabelCount >= 2 ? 'What the plaques say' : 'What the plaque says';

  // ---------- Structured data (JSON-LD) ----------
  // Ships in the server-rendered HTML. A TouristAttraction describes the
  // marker site (with geo + locality where we have them); a BreadcrumbList
  // mirrors the on-page Home › Markers › Marker trail. Only fields we
  // actually have are emitted — no empty or guessed values.
  const pageUrl = `${BASE}/marker/${slug}`;

  const attractionLd = {
    '@context': 'https://schema.org',
    '@type': 'TouristAttraction',
    name: marker.name,
    description: toPlainText(marker.description),
    url: pageUrl,
  };
  if (hasCoords) {
    attractionLd.geo = {
      '@type': 'GeoCoordinates',
      latitude: marker.latitude,
      longitude: marker.longitude,
    };
  }
  const address = {};
  if (marker.city) address.addressLocality = marker.city;
  if (marker.state) address.addressRegion = marker.state;
  if (Object.keys(address).length > 0) {
    attractionLd.address = {
      '@type': 'PostalAddress',
      ...address,
      addressCountry: 'US',
    };
  }

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${BASE}/` },
      { '@type': 'ListItem', position: 2, name: 'Markers', item: `${BASE}/markers` },
      ...(cHref
        ? [
            { '@type': 'ListItem', position: 3, name: cLabel, item: `${BASE}${cHref}` },
            { '@type': 'ListItem', position: 4, name: marker.name, item: pageUrl },
          ]
        : [{ '@type': 'ListItem', position: 3, name: marker.name, item: pageUrl }]),
    ],
  };

  // Escape "<" so prose containing "</script>" can't break out of the tag.
  const jsonLdHtml = JSON.stringify([attractionLd, breadcrumbLd]).replace(
    /</g,
    '\\u003c'
  );

  return (
    <main style={styles.main}>
      {/* Structured data for search engines (read from the server-rendered HTML) */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml }}
      />

      {/* Breadcrumb */}
      <nav style={styles.breadcrumb}>
        <Link href="/" prefetch={false} style={styles.crumbLink}>
          Home
        </Link>
        <span style={styles.crumbSep}>›</span>
        <Link href="/markers" prefetch={false} style={styles.crumbLink}>
          Markers
        </Link>
        <span style={styles.crumbSep}>›</span>
        {cHref && (
          <>
            <Link href={cHref} prefetch={false} style={styles.crumbLink}>
              {cLabel}
            </Link>
            <span style={styles.crumbSep}>›</span>
          </>
        )}
        <span style={styles.crumbCurrent}>{marker.name}</span>
      </nav>

      {/* Title block */}
      <header style={styles.hero}>
        <div style={styles.eyebrow}>
          Historical Marker{num ? ` · No. ${num}` : ''}
        </div>
        <h1 style={styles.title}>{marker.name}</h1>
        <div style={styles.metaLine}>
          {locationBits && <>{locationBits} · </>}
          <Link href={`/${stSlug}`} style={styles.stateLink}>
            {marker.state}
          </Link>
        </div>
        {erectedText && <div style={styles.erectedLine}>{erectedText}</div>}
        <ListenButton
          parts={[
            marker.name,
            marker.article
              ? toPlainText(marker.article.split(/\n\nSources: /)[0].replace(/^## /gm, '').replace(/\*\*/g, ''))
              : toPlainText(marker.description),
            marker.inscription
              ? `The marker reads: ${marker.inscription.replace(/\[[^\]]*\]/g, ' ')}`
              : '',
          ]}
        />
      </header>

      {/* The editorial description — the reason this page exists */}
      <section style={styles.section}>
        {marker.article ? (
          <ProseBlocks
            text={marker.article}
            headingStyle={styles.articleHeading}
            textStyle={styles.bodyText}
            sourceStyle={styles.articleSources}
            hidden={hidden}
          />
        ) : (
          descriptionBlocks.map((p, i) => (
            <p key={i} style={styles.bodyText}>
              {parseInlineLinks(p, hidden)}
            </p>
          ))
        )}
      </section>

      {/* The plaque's own text */}
      {marker.inscription && (
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>{inscriptionHeading}</h2>
          <blockquote style={styles.inscription}>{marker.inscription}</blockquote>
        </section>
      )}

      <InArticleAd />

      {/* Map */}
      {hasCoords && (
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>Where it stands</h2>
          <MarkerMap
            marker={{
              name: marker.name,
              latitude: marker.latitude,
              longitude: marker.longitude,
              category: 'Historical marker',
              tagline: locationBits || marker.state,
            }}
          />
          <div style={styles.coordsLine}>
            {marker.latitude.toFixed(5)}, {marker.longitude.toFixed(5)}
            {' · '}
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${marker.latitude},${marker.longitude}`}
              target="_blank"
              rel="noopener noreferrer"
              style={styles.link}
            >
              Directions
            </a>
          </div>
        </section>
      )}

      {/* Nearby places */}
      {nearbyPois.length > 0 && (
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>Worth the stop nearby</h2>
          <ul style={styles.nearbyList}>
            {nearbyPois.map((p) => (
              <li key={p.slug} style={styles.nearbyItem}>
                <Link href={`/poi/${p.slug}`} rel={p.noindex ? 'nofollow' : undefined} style={styles.nearbyLink}>
                  {p.name}
                </Link>
                <span style={styles.nearbyMiles}>, {fmtMiles(p.miles)}</span>
                {p.tagline && <div style={styles.nearbyTagline}>{p.tagline}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Nearby markers with pages of their own */}
      {nearbyMarkers.length > 0 && (
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>More markers nearby</h2>
          <ul style={styles.nearbyList}>
            {nearbyMarkers.map((m) => (
              <li key={m.slug} style={styles.nearbyItem}>
                <Link href={`/marker/${m.slug}`} rel={markersHidden.has(m.slug) ? 'nofollow' : undefined} style={styles.nearbyLink}>
                  {m.name}
                </Link>
                <span style={styles.nearbyMiles}>, {fmtMiles(m.miles)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <InArticleAd />

      {/* Source credit */}
      {sourceLabel(marker.source_url) && (
        <footer style={styles.sourceLine}>
          Marker record:{' '}
          <a
            href={marker.source_url}
            target="_blank"
            rel="noopener noreferrer"
            style={styles.link}
          >
            {sourceLabel(marker.source_url)}
          </a>
        </footer>
      )}

      <div style={styles.backRow}>
        <Link href="/markers" style={styles.link}>
          ← All historical markers
        </Link>
      </div>
    </main>
  );
}

const styles = {
  main: {
    maxWidth: '46rem',
    margin: '0 auto',
    padding: 'clamp(1rem, 4vw, 2.5rem)',
    fontFamily: "'Outfit', -apple-system, BlinkMacSystemFont, sans-serif",
    color: COLORS.ink,
  },

  link: { color: COLORS.coral, textDecoration: 'none', fontWeight: 600 },

  breadcrumb: {
    fontSize: '0.9rem',
    color: COLORS.warmGray,
    marginBottom: '1.5rem',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
    alignItems: 'center',
  },
  crumbLink: { color: COLORS.warmGray, textDecoration: 'none' },
  crumbSep: { color: '#bbb' },
  crumbCurrent: { color: COLORS.ink, fontWeight: 500 },

  hero: {
    marginBottom: '2.5rem',
    paddingBottom: '1.75rem',
    borderBottom: `3px solid ${COLORS.violet}`,
  },
  eyebrow: {
    fontSize: '0.85rem',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.1em',
    color: COLORS.violet,
    marginBottom: '0.75rem',
  },
  title: {
    fontFamily: "'Fraunces', Georgia, serif",
    fontSize: 'clamp(2rem, 6vw, 3.25rem)',
    fontWeight: 600,
    margin: '0 0 0.75rem 0',
    lineHeight: 1.08,
    color: COLORS.ink,
  },
  metaLine: {
    fontSize: '1rem',
    color: COLORS.warmGray,
    marginBottom: '0.35rem',
  },
  stateLink: { color: COLORS.coral, textDecoration: 'none', fontWeight: 600 },
  erectedLine: {
    fontSize: '0.85rem',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    color: COLORS.warmGray,
  },

  section: { marginBottom: '2.75rem' },
  sectionHeading: {
    fontFamily: "'Fraunces', Georgia, serif",
    fontSize: 'clamp(1.35rem, 3.5vw, 1.8rem)',
    fontWeight: 600,
    margin: '0 0 1rem 0',
    color: COLORS.ink,
  },
  articleHeading: {
    fontFamily: "'Fraunces', Georgia, serif",
    fontSize: 'clamp(1.35rem, 3.5vw, 1.8rem)',
    fontWeight: 600,
    margin: '2rem 0 1rem 0',
    color: COLORS.ink,
  },
  articleSources: { fontSize: '0.9rem', lineHeight: 1.6, color: COLORS.warmGray, margin: '1.75rem 0 0 0' },
  bodyText: {
    fontSize: '1.08rem',
    lineHeight: 1.75,
    margin: '0 0 1.25rem 0',
    color: '#2a2a3e',
  },
  inscription: {
    margin: 0,
    padding: '1.25rem 1.5rem',
    borderLeft: `3px solid ${COLORS.violet}`,
    background: 'rgba(157, 77, 221, 0.06)',
    borderRadius: '0 12px 12px 0',
    fontFamily: "'Fraunces', Georgia, serif",
    fontSize: '1.02rem',
    lineHeight: 1.7,
    color: '#2a2a3e',
    whiteSpace: 'pre-line',
  },
  coordsLine: {
    fontSize: '0.85rem',
    color: COLORS.warmGray,
    marginTop: '0.6rem',
  },

  nearbyList: { listStyle: 'none', margin: 0, padding: 0 },
  nearbyItem: {
    padding: '0.85rem 0',
    borderBottom: '1px solid rgba(26,26,46,0.08)',
  },
  nearbyLink: {
    color: COLORS.ink,
    textDecoration: 'none',
    fontWeight: 600,
    fontSize: '1.02rem',
  },
  nearbyMiles: { color: COLORS.warmGray, fontSize: '0.9rem' },
  nearbyTagline: {
    fontSize: '0.9rem',
    color: COLORS.warmGray,
    marginTop: '0.2rem',
    lineHeight: 1.45,
  },

  sourceLine: {
    fontSize: '0.8rem',
    color: COLORS.warmGray,
    marginBottom: '2rem',
    fontStyle: 'italic',
  },
  backRow: { marginTop: '1rem' },
};
