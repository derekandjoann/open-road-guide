import { db as supabase, need } from '../../../lib/db';
import { notFound } from 'next/navigation';
import { Fragment, cache } from 'react';
import { getCategoryColor, getCategoryEmoji } from '../../../lib/categoryColors';
import { toSlug } from '../../../lib/slug';
import { parseInlineLinks } from '../../../lib/parseInlineLinks';
import ListenButton from '../../../components/ListenButton';
import InArticleAd from '../../../components/InArticleAd';
import PoiMap from './PoiMap';
import { heroImage, hasHeroImage, thumbImage, hasThumbImage } from '../../../lib/images';
import { snippet } from '../../../lib/plainText';
import { hiddenLast, hiddenMarkers, hiddenPlaces, placeSlugsIn, placeRel } from '../../../lib/hiddenPlaces';
import { countyHref, countyLabel } from '../../../lib/county';
import { sourceList } from '../../../lib/sources';

// Render every POI on demand (server-side) rather than statically at build
// time. This is deliberate: POI prose lives in Supabase and is edited
// constantly, and the established workflow is that those edits go live
// instantly with no deploy. Static generation (generateStaticParams) would
// bake the prose at build time and make every edit deploy-gated. Dynamic
// rendering keeps prose live-instant AND still ships fully server-rendered
// HTML plus real per-POI <title>/<meta>/Open Graph tags (via generateMetadata
// below) that crawlers can read — which is the whole SEO win.
// Pages are built on a visitor's first request, then served from the cache
// and rebuilt in the background at most once a day, so a database edit
// shows up within a day with no deploy, and the database isn't asked
// again on every view.
export const revalidate = 86400;
export async function generateStaticParams() {
  return [];
}


// Colors for tag pills, keyed by tag_category slug.
// These match the Open Road Guide palette (coral, teal, yellow, violet) with a few extras.
const CATEGORY_COLORS = {
  theme:     { bg: '#fef0ed', border: '#ff6b5b', text: '#c43d2d' }, // coral
  geology:   { bg: '#fdf4e3', border: '#d4a017', text: '#8a6508' }, // sandstone gold
  activity:  { bg: '#e6f4f4', border: '#2ba6a4', text: '#0f5957' }, // teal
  season:    { bg: '#fef7e0', border: '#ffb627', text: '#946600' }, // sunny yellow
  vibe:      { bg: '#f0ebf7', border: '#7b5fb8', text: '#4a3680' }, // violet
  practical: { bg: '#eef0f3', border: '#5a6577', text: '#2e3744' }, // slate
};

function getTagColors(categorySlug) {
  return CATEGORY_COLORS[categorySlug] || CATEGORY_COLORS.practical;
}

// Format a distance in miles for the Nearby cards: one decimal under 10 mi,
// whole numbers above. e.g. 0.3 -> "0.3 mi away", 28.1 -> "28 mi away".
function formatDistance(miles) {
  if (miles == null) return null;
  const n = miles < 10 ? Math.round(miles * 10) / 10 : Math.round(miles);
  return `${n} mi away`;
}

// Flatten markdown prose to clean plain text for JSON-LD structured data:
// turn [label](href) into just "label", drop stray markdown punctuation, and
// collapse whitespace/newlines into single spaces.
function toPlainText(md) {
  return (md || '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Fetch a single published POI by its database slug (fast path), falling back
// to scanning all published POIs and matching on a name-derived slug. The
// fallback keeps older links working for any POI whose slug column doesn't
// match its name-generated slug. `columns` lets callers fetch only what they
// need (generateMetadata wants a few fields; the page wants everything).
// One read shared by the page and its metadata (cache()). A failed query
// throws (need) instead of falling through: the old code treated a timeout as
// "no such slug" and then read every published place with select('*') to look
// for a name match, which turned each slow moment into a full-table read.
// The name fallback now reads only slug and name, and only after the slug
// lookup has really come back empty.
const fetchPoiBySlug = cache(async (slug) => {
  const matchByDbSlug = need(
    await supabase.from('pois').select('*').eq('slug', slug).eq('published', true).maybeSingle(),
    'place'
  );
  if (matchByDbSlug) return matchByDbSlug;

  const names = need(
    await supabase.from('pois').select('id, name').eq('published', true),
    'place names'
  );
  const hit = (names || []).find((p) => toSlug(p.name) === slug);
  if (!hit) return null;

  return need(
    await supabase.from('pois').select('*').eq('id', hit.id).maybeSingle(),
    'place'
  );
});

// Server-rendered metadata. The title, description, Open Graph tags and
// canonical now ship in the initial HTML, so crawlers see them instead of the
// old client-side document.title / injected-<meta> shell.
export async function generateMetadata({ params }) {
  const { slug } = await params;

  const poi = await fetchPoiBySlug(slug);

  // Missing or unpublished slug: hand off to app/not-found.js, which sends a
  // real 404 status (and noindex) instead of a "not found" page served as 200.
  if (!poi) {
    notFound();
  }

  const title = poi.seo_title || `${poi.name} | Open Road Guide`;
  const description =
    poi.meta_description ||
    poi.tagline ||
    (poi.description
      ? snippet(poi.description, 158)
      : `Visit ${poi.name} on a road trip through ${poi.state || 'the United States'}.`);
  const url = `https://openroadguide.com/poi/${slug}`;

  // The place's own photo as the share image (Facebook, iMessage, X and the
  // like), when it has one. Places without a photo keep the plain card.
  const shareImage = hasThumbImage(poi) ? thumbImage(poi, 1600) : '';
  const shareAlt = poi.thumbnail_alt || poi.name;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    // Thin places waiting for more detail stay up for visitors but ask search
    // engines not to list them (pois.noindex, set in the database).
    robots: poi.noindex ? { index: false, follow: true } : undefined,
    openGraph: {
      title,
      description,
      type: 'article',
      url,
      ...(shareImage ? { images: [{ url: shareImage, alt: shareAlt }] } : {}),
    },
    ...(shareImage
      ? { twitter: { card: 'summary_large_image', title, description, images: [{ url: shareImage, alt: shareAlt }] } }
      : {}),
  };
}

export default async function PoiDetailPage({ params }) {
  const { slug } = await params;

  // 1. Fetch the POI (db-slug fast path, then name-derived fallback).
  const poi = await fetchPoiBySlug(slug);

  // ---------- Not found state ----------
  // A real 404 via the site-wide app/not-found.js. The old inline "Place Not
  // Found" screen rendered with HTTP 200, which search engines log as a soft 404.
  if (!poi) {
    notFound();
  }

  // 2. Fetch tags for this POI, joined with tag_categories so we can color them.
  //    Tags are needed up front because the theme-based "related" fallback
  //    (when geo-nearby is unavailable) ranks by shared-tag overlap.
  const poiTagRows = need(await supabase
    .from('poi_tags')
    .select(`
      tag:tags (
        id,
        slug,
        name,
        description,
        category:tag_categories ( slug, name )
      )
    `)
    .eq('poi_id', poi.id), 'place tags');

  const tags = (poiTagRows || [])
    .map((row) => row.tag)
    .filter(Boolean);

  // 3. Fetch stories, regions, and geo-nearby POIs in parallel.
  const [storyRes, regionRes, routeRes, nearbyRes, nearbyMarkersRes] = await Promise.all([
    // Stories that feature this POI via the story_pois join table.
    supabase
      .from('story_pois')
      .select(`
        story:stories (
          id,
          slug,
          title,
          subtitle,
          excerpt,
          story_type,
          hero_image_url,
          hero_image_public_id,
          hero_image_alt,
          reading_time_minutes,
          author_name,
          published,
          noindex,
          published_at,
          created_at
        )
      `)
      .eq('poi_id', poi.id),

    // Region(s) this POI belongs to, via the region_pois join table.
    supabase
      .from('region_pois')
      .select(`
        region:regions (
          slug,
          name,
          published
        )
      `)
      .eq('poi_id', poi.id),

    // Scenic drive(s) this POI sits on, via the route_pois join table —
    // powers the "On these drives" line in the hero and the breadcrumb-adjacent
    // cross-linking that makes routes discoverable from their stops.
    supabase
      .from('route_pois')
      .select(`
        route:routes (
          slug,
          name,
          published
        )
      `)
      .eq('poi_id', poi.id),

    // NEARBY POIs by geographic distance (primary path). Calls nearby_pois(),
    // which ranks all other published POIs by great-circle distance. Only
    // attempted when this POI has a slug and coordinates.
    (poi.slug && poi.latitude != null && poi.longitude != null)
      ? supabase.rpc('nearby_pois', { target_slug: poi.slug, max_results: 6 })
      : Promise.resolve({ data: null }),

    // NEARBY MARKERS by geographic distance. Calls nearby_markers(), the twin
    // of nearby_pois(): the nearest described + slugged historical markers.
    // Closes the cross-type loop so POI pages link out to marker pages (which
    // already link back to POIs). Same slug + coordinates guard.
    (poi.slug && poi.latitude != null && poi.longitude != null)
      ? supabase.rpc('nearby_markers', { target_slug: poi.slug, max_results: 6 })
      : Promise.resolve({ data: null }),
  ]);

  // Stories: only published, newest first (published_at, falling back to created_at).
  const storyRows = need(storyRes, 'place stories');
  const regionRows = need(regionRes, 'place regions');
  const routeRows = need(routeRes, 'place drives');
  need(nearbyRes, 'nearby places');
  need(nearbyMarkersRes, 'nearby markers');

  const stories = (storyRows || [])
    .map((row) => row.story)
    .filter((s) => s && s.published)
    .sort((a, b) => {
      const aDate = a.published_at || a.created_at;
      const bDate = b.published_at || b.created_at;
      return new Date(bDate) - new Date(aDate);
    });

  // Regions: only published, alphabetical.
  const regions = (regionRows || [])
    .map((row) => row.region)
    .filter((r) => r && r.published)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Drives: only published, alphabetical. A stop on a scenic byway should
  // always link back to the byway.
  const drives = (routeRows || [])
    .map((row) => row.route)
    .filter((r) => r && r.published)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Breadcrumb geography: Home / State / Region / Place. The state hub slug is
  // derived from the state's full name (matches states.slug for all current
  // states); the region is this POI's first (alphabetical) published region.
  const stateSlug = poi.state ? toSlug(poi.state) : null;
  const crumbRegion = regions.length > 0 ? regions[0] : null;

  // 4. Resolve the "Nearby / Related" list. Prefer geographic results; fall
  //    back to theme-based (shared tags, then same category) only when geo is
  //    unavailable or empty — mirroring the original client logic exactly.
  let relatedPois = [];
  let nearbyIsGeo = false;

  const nearbyData = nearbyRes?.data;
  if (nearbyData && nearbyData.length > 0) {
    const withDistance = nearbyData.filter((p) => p.distance_miles != null);
    if (withDistance.length > 0) {
      relatedPois = withDistance;
      nearbyIsGeo = true;
    }
  }

  if (!nearbyIsGeo) {
    // ---- Fallback: original theme-based related stops ----
    // Shared tags first (most-overlap wins), then same-category.
    const myTagIds = tags.map((t) => t.id);

    if (myTagIds.length > 0) {
      // Every poi_tag row for any of my tags, excluding this POI itself.
      const sharedRows = need(await supabase
        .from('poi_tags')
        .select('poi_id, tag_id')
        .in('tag_id', myTagIds)
        .neq('poi_id', poi.id), 'poi sharedRows');

      // Tally overlap counts per POI.
      const overlap = {};
      (sharedRows || []).forEach((r) => {
        overlap[r.poi_id] = (overlap[r.poi_id] || 0) + 1;
      });

      // Sort POIs by shared-tag count, take the top 4.
      const topPoiIds = Object.entries(overlap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([id]) => id);

      if (topPoiIds.length > 0) {
        const relatedData = need(await supabase
          .from('pois')
          .select('id, name, slug, category, tagline')
          .eq('published', true)
          .in('id', topPoiIds), 'poi relatedData');

        // Preserve the sort order from overlap counts.
        relatedPois = topPoiIds
          .map((id) => relatedData?.find((p) => p.id === id))
          .filter(Boolean);
      }
    } else {
      // No tags assigned yet → fall back to same-category POIs so the section isn't empty.
      const sameCategory = need(await supabase
        .from('pois')
        .select('id, name, slug, category, tagline')
        .eq('published', true)
        .eq('category', poi.category)
        .neq('id', poi.id)
        .limit(4), 'poi sameCategory');
      relatedPois = sameCategory || [];
    }
  }

  // Which linked places (cards and text) are kept out of search results.
  const markersHidden = await hiddenMarkers((nearbyMarkersRes.data || []).map((m) => m.slug));
  const hidden = await hiddenPlaces([
    ...relatedPois.map((p) => p.slug),
    ...placeSlugsIn(poi.description, poi.fun_fact),
  ]);

  // Nearby historical markers (geo only). Capped at 30 mi so "nearby" stays
  // honest — roughly the radius the marker page uses for its own nearby lists.
  // Silently empty when this POI has no described markers within range (e.g.
  // Arizona, whose markers aren't imported yet), so the section won't render.
  const nearbyMarkers = (nearbyMarkersRes?.data || []).filter(
    (m) => m && m.slug && m.distance_miles != null && m.distance_miles <= 30
  );

  // ---------- Main render ----------
  const color = getCategoryColor(poi.category);
  const emoji = getCategoryEmoji(poi.category);
  const categoryLabel = poi.category
    ? poi.category.charAt(0).toUpperCase() + poi.category.slice(1)
    : 'Place';

  // Split description into blocks for paragraph + heading rendering.
  // Mirrors the story renderer's behavior:
  //   "## Foo"  -> section heading (h2)
  //   "### Bar" -> sub-heading (h3)
  //   anything else -> paragraph with inline link parsing
  const descriptionBlocks = (poi.description || '')
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  // ---------- Structured data (JSON-LD) ----------
  // Ships in the server-rendered HTML so crawlers can read it directly. A
  // TouristAttraction describes the place itself (with geo + locality where we
  // have them); a BreadcrumbList mirrors the on-page Home › Explore › Place
  // trail so Google can show a breadcrumb in results. Only fields we actually
  // have are emitted — no empty or guessed values.
  const poiUrl = `https://openroadguide.com/poi/${slug}`;
  const ldDescription =
    poi.meta_description ||
    poi.tagline ||
    toPlainText(poi.description || '').slice(0, 500) ||
    `Visit ${poi.name} on a road trip through ${poi.state || 'the United States'}.`;

  const attractionLd = {
    '@context': 'https://schema.org',
    '@type': 'TouristAttraction',
    name: poi.name,
    description: ldDescription,
    url: poiUrl,
  };
  if (poi.nearest_city) {
    attractionLd.address = {
      '@type': 'PostalAddress',
      addressLocality: poi.nearest_city,
      addressCountry: 'US',
    };
  }
  if (poi.latitude != null && poi.longitude != null) {
    attractionLd.geo = {
      '@type': 'GeoCoordinates',
      latitude: poi.latitude,
      longitude: poi.longitude,
    };
  }

  // Breadcrumb trail mirrors the on-page one: Home / State / Region / Place,
  // dropping any level we don't have data for. Positions are renumbered so the
  // list is always contiguous.
  const crumbItems = [
    { name: 'Home', item: 'https://openroadguide.com/' },
    ...(stateSlug
      ? [{ name: poi.state, item: `https://openroadguide.com/${stateSlug}` }]
      : []),
    ...(crumbRegion
      ? [{ name: crumbRegion.name, item: `https://openroadguide.com/region/${crumbRegion.slug}` }]
      : []),
    { name: poi.name, item: poiUrl },
  ];

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbItems.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: c.item,
    })),
  };

  // Escape "<" so a description containing "</script>" can't break out of the tag.
  const jsonLdHtml = JSON.stringify([attractionLd, breadcrumbLd]).replace(/</g, '\\u003c');

  return (
    <div style={{
      fontFamily: "'Outfit', sans-serif",
      color: '#1a1a2e',
      background: '#f8f7f4',
      minHeight: '100vh',
    }}>

      {/* Structured data for search engines (read from the server-rendered HTML) */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml }}
      />


      {/* Breadcrumb */}
      <div style={{
        padding: '12px 20px',
        background: '#fff',
        borderBottom: '1px solid #e8e6e1',
        fontSize: '13px',
        color: '#999',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}>
        <a href="/" style={{ color: '#999', textDecoration: 'none' }}>Home</a>
        {stateSlug && (
          <>
            {' / '}
            <a href={`/${stateSlug}`} style={{ color: '#999', textDecoration: 'none' }}>{poi.state}</a>
          </>
        )}
        {crumbRegion && (
          <>
            {' / '}
            <a href={`/region/${crumbRegion.slug}`} style={{ color: '#999', textDecoration: 'none' }}>{crumbRegion.name}</a>
          </>
        )}
        {' / '}
        <span style={{ color: '#1a1a2e', fontWeight: 600 }}>{poi.name}</span>
      </div>

      {/* Hero photo band — renders only when this POI has a thumbnail.
          POIs without one keep the clean navy gradient header below.
          Uses the same proven pattern as the region/route heroes:
          render/image with resize=contain + height:'auto' (natural aspect,
          no objectFit cover / fixed aspectRatio) — that combination is what
          avoids the double-crop zoom. Centered on a dark band so a portrait
          frame letterboxes cleanly instead of cropping. */}
      {hasThumbImage(poi) && (
        <section style={{
          width: '100%',
          background: '#0f0f1a',
          display: 'flex',
          justifyContent: 'center',
          lineHeight: 0,
        }}>
          <div style={{ position: 'relative', width: '100%', maxWidth: '1100px' }}>
            <img
              src={thumbImage(poi, 1600)}
              alt={poi.thumbnail_alt || poi.name}
              loading="eager"
              style={{
                display: 'block',
                width: '100%',
                height: 'auto',
              }}
            />
            {/* Photo credit — renders only for images that carry an
                attribution requirement (CC BY / CC BY-SA). Public-domain
                thumbnails leave thumbnail_credit null and show nothing.
                Overlaid bottom-right so it never disturbs the flush band. */}
            {poi.thumbnail_credit && (
              <span style={{
                position: 'absolute',
                right: '8px',
                bottom: '8px',
                padding: '3px 8px',
                fontSize: '11px',
                lineHeight: 1.3,
                fontFamily: "'Outfit', sans-serif",
                color: 'rgba(255,255,255,0.92)',
                background: 'rgba(0,0,0,0.55)',
                borderRadius: '4px',
                letterSpacing: '0.01em',
              }}>
                {parseInlineLinks(poi.thumbnail_credit)}
              </span>
            )}
          </div>
        </section>
      )}

      {/* Hero */}
      <section style={{
        background: 'linear-gradient(145deg, #1a1a2e 0%, #16213e 60%, #0f3460 100%)',
        padding: 'clamp(40px, 8vw, 60px) 20px clamp(50px, 9vw, 70px)',
        position: 'relative',
        overflow: 'hidden',
      }}>
        <div style={{
          position: 'absolute',
          width: '350px',
          height: '350px',
          borderRadius: '50%',
          background: `radial-gradient(circle, ${color}25 0%, transparent 70%)`,
          top: '-80px',
          right: '-40px',
          pointerEvents: 'none',
        }} />

        <div style={{
          maxWidth: '800px',
          margin: '0 auto',
          position: 'relative',
          zIndex: 2,
        }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            background: `${color}20`,
            border: `1px solid ${color}40`,
            borderRadius: '20px',
            padding: '6px 16px',
            marginBottom: '20px',
          }}>
            <span style={{ fontSize: '16px' }}>{emoji}</span>
            <span style={{
              fontSize: '13px',
              fontWeight: 600,
              color: color,
              textTransform: 'uppercase',
              letterSpacing: '1px',
            }}>{categoryLabel}</span>
          </div>

          <h1 style={{
            fontFamily: "'Fraunces', serif",
            fontSize: 'clamp(28px, 6vw, 52px)',
            fontWeight: 900,
            color: '#fff',
            lineHeight: 1.1,
            marginBottom: '16px',
          }}>{poi.name}</h1>

          {/* Region link(s) — surfaces which region this place belongs to */}
          {regions.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              fontSize: 'clamp(13px, 2vw, 15px)',
              fontWeight: 600,
              marginBottom: '16px',
            }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'rgba(255,255,255,0.55)',
              }}>
                <span aria-hidden="true" style={{ fontSize: '14px' }}>📍</span>
                Part of
              </span>
              {regions.map((region) => (
                <a
                  key={region.slug}
                  href={`/region/${region.slug}`}
                  style={{
                    color: 'rgba(255,255,255,0.92)',
                    textDecoration: 'none',
                    borderBottom: '1.5px solid rgba(157,78,221,0.85)',
                    paddingBottom: '1px',
                  }}
                >
                  {(region.name || '').trim()}
                </a>
              ))}
            </div>
          )}

          {/* Drive link(s) — surfaces which scenic byways this stop sits on */}
          {drives.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              fontSize: 'clamp(13px, 2vw, 15px)',
              fontWeight: 600,
              marginBottom: '16px',
            }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'rgba(255,255,255,0.55)',
              }}>
                <span aria-hidden="true" style={{ fontSize: '14px' }}>🛣️</span>
                On {drives.length === 1 ? 'this drive' : 'these drives'}
              </span>
              {drives.map((drive) => (
                <a
                  key={drive.slug}
                  href={`/route/${drive.slug}`}
                  style={{
                    color: 'rgba(255,255,255,0.92)',
                    textDecoration: 'none',
                    borderBottom: '1.5px solid rgba(78,205,196,0.85)',
                    paddingBottom: '1px',
                  }}
                >
                  {(drive.name || '').trim()}
                </a>
              ))}
            </div>
          )}

          {poi.tagline && (
            <p style={{
              fontSize: 'clamp(15px, 2.5vw, 20px)',
              color: 'rgba(255,255,255,0.7)',
              lineHeight: 1.5,
              maxWidth: '600px',
              marginBottom: tags.length > 0 ? '24px' : '0',
            }}>{poi.tagline}</p>
          )}

          {/* Tag pills */}
          {tags.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '8px',
              marginTop: poi.tagline ? '0' : '20px',
            }}>
              {tags.map((tag) => {
                const tagCategorySlug = tag.category?.slug || 'practical';
                const colors = getTagColors(tagCategorySlug);
                return (
                  <a
                    key={tag.id}
                    href={`/tag/${tag.slug}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '6px 14px',
                      background: colors.bg,
                      color: colors.text,
                      border: `1px solid ${colors.border}60`,
                      borderRadius: '20px',
                      fontSize: '13px',
                      fontWeight: 600,
                      textDecoration: 'none',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tag.name}
                  </a>
                );
              })}
            </div>
          )}

          {/* Info chips */}
          <div style={{
            display: 'flex',
            gap: '10px',
            marginTop: '24px',
            flexWrap: 'wrap',
          }}>
            {poi.visit_duration && (
              <InfoChip icon="⏱" label="Duration" value={poi.visit_duration} />
            )}
            {poi.admission && (
              <InfoChip icon="🎟" label="Admission" value={poi.admission} />
            )}
            {poi.best_season && (
              <InfoChip icon="📅" label="Best Season" value={poi.best_season} />
            )}
          </div>
        </div>
      </section>

      {/* Body content */}
      <div style={{
        maxWidth: '900px',
        margin: '0 auto',
        padding: '0 20px',
      }}>

        <div style={{ margin: '0 0 24px' }}>
          <ListenButton
            parts={[
              poi.name,
              poi.tagline || '',
              toPlainText(poi.description || ''),
              poi.fun_fact ? `Did you know? ${toPlainText(poi.fun_fact)}` : '',
            ]}
          />
        </div>

        {poi.fun_fact && (
          <div style={{
            background: '#fff',
            borderRadius: '14px',
            padding: 'clamp(18px, 4vw, 24px) clamp(20px, 4vw, 28px)',
            marginTop: '-30px',
            position: 'relative',
            zIndex: 3,
            border: '1.5px solid #e8e6e1',
            boxShadow: '0 4px 20px rgba(0,0,0,0.06)',
          }}>
            <div style={{
              display: 'flex',
              gap: '12px',
              alignItems: 'flex-start',
            }}>
              <span style={{
                fontSize: '24px',
                flexShrink: 0,
                marginTop: '2px',
              }}>💡</span>
              <div>
                <div style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: '#ffb627',
                  textTransform: 'uppercase',
                  letterSpacing: '1px',
                  marginBottom: '6px',
                }}>Fun Fact</div>
                <div style={{
                  fontSize: '16px',
                  color: '#444',
                  lineHeight: 1.6,
                  fontStyle: 'italic',
                }}>{parseInlineLinks(poi.fun_fact, hidden)}</div>
              </div>
            </div>
          </div>
        )}

        {poi.description && descriptionBlocks.length > 0 && (
          <section style={{ marginTop: '40px' }}>
            <h2 style={{
              fontFamily: "'Fraunces', serif",
              fontSize: 'clamp(22px, 4.5vw, 24px)',
              fontWeight: 800,
              color: '#1a1a2e',
              marginBottom: '16px',
            }}>The Story</h2>
            <div style={{
              fontSize: '16px',
              color: '#444',
              lineHeight: 1.8,
            }}>
              {descriptionBlocks.map((block, i) => {
                // Order matters: check ### before ## (since ### also starts with ##)
                if (block.startsWith('### ')) {
                  return (
                    <h3
                      key={i}
                      style={{
                        fontFamily: "'Fraunces', serif",
                        fontSize: 'clamp(17px, 3vw, 19px)',
                        fontWeight: 500,
                        fontStyle: 'italic',
                        color: '#3a3a4e',
                        margin: '24px 0 8px 0',
                        lineHeight: 1.3,
                      }}
                    >
                      {block.slice(4)}
                    </h3>
                  );
                }
                if (block.startsWith('## ')) {
                  return (
                    <h2
                      key={i}
                      style={{
                        fontFamily: "'Fraunces', serif",
                        fontSize: 'clamp(19px, 3.5vw, 22px)',
                        fontWeight: 600,
                        color: '#1a1a2e',
                        margin: '32px 0 12px 0',
                        lineHeight: 1.25,
                      }}
                    >
                      {block.slice(3)}
                    </h2>
                  );
                }
                // One in-article ad after the 2nd paragraph of a longer story.
                const paraNo = descriptionBlocks.slice(0, i + 1).filter((b) => !b.startsWith('## ') && !b.startsWith('### ')).length;
                const adHere = paraNo === 2 && descriptionBlocks.length >= 4 && !descriptionBlocks[i].startsWith('#');
                return (
                  <Fragment key={i}>
                    <p style={{ margin: '0 0 1.2em 0' }}>{parseInlineLinks(block, hidden)}</p>
                    {adHere && <InArticleAd />}
                  </Fragment>
                );
              })}
            </div>
            {/* The pages this write-up was checked against (pois.sources) */}
            {sourceList(poi.sources).length > 0 && (
              <p style={{ fontSize: '14px', color: '#666', lineHeight: 1.7, margin: '8px 0 0 0' }}>
                Sources:{' '}
                {sourceList(poi.sources).map((src, i) => (
                  <Fragment key={src.url}>
                    {i > 0 && '; '}
                    <a href={src.url} target="_blank" rel="noopener noreferrer" style={{ color: '#666', textDecoration: 'underline', overflowWrap: 'anywhere' }}>{src.label}</a>
                  </Fragment>
                ))}
              </p>
            )}
          </section>
        )}

        <section style={{ marginTop: '40px' }}>
          <h2 style={{
            fontFamily: "'Fraunces', serif",
            fontSize: 'clamp(22px, 4.5vw, 24px)',
            fontWeight: 800,
            color: '#1a1a2e',
            marginBottom: '16px',
          }}>Visitor Info</h2>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: '12px',
          }}>
            {poi.visit_duration && (
              <InfoCard icon="⏱" label="Time Needed" value={poi.visit_duration} />
            )}
            {poi.admission && (
              <InfoCard icon="🎟" label="Admission" value={poi.admission} />
            )}
            {poi.best_season && (
              <InfoCard icon="📅" label="Best Season" value={poi.best_season} />
            )}
            {poi.address && (
              <InfoCard icon="📍" label="Location" value={poi.address} />
            )}
            {poi.nearest_highway && (
              <InfoCard icon="🛣️" label="Highway" value={poi.nearest_highway} />
            )}
          </div>
        </section>

        <section style={{ marginTop: '40px' }}>
          <h2 style={{
            fontFamily: "'Fraunces', serif",
            fontSize: 'clamp(22px, 4.5vw, 24px)',
            fontWeight: 800,
            color: '#1a1a2e',
            marginBottom: '16px',
          }}>On the Map</h2>
          <div style={{
            borderRadius: '14px',
            overflow: 'hidden',
            border: '1.5px solid #e8e6e1',
          }}>
            <PoiMap poi={poi} />
          </div>
        </section>

        {/* ---------- Stories Featuring This Place ---------- */}
        {stories.length > 0 && (
          <section style={{ marginTop: '48px' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              marginBottom: '6px',
            }}>
              <span style={{
                display: 'inline-block',
                width: '24px',
                height: '3px',
                background: '#ff6b5b',
                borderRadius: '2px',
              }} />
              <span style={{
                fontSize: '12px',
                fontWeight: 700,
                color: '#ff6b5b',
                textTransform: 'uppercase',
                letterSpacing: '1.5px',
              }}>Stories</span>
            </div>
            <h2 style={{
              fontFamily: "'Fraunces', serif",
              fontSize: 'clamp(22px, 4.5vw, 24px)',
              fontWeight: 800,
              color: '#1a1a2e',
              marginBottom: '6px',
            }}>
              {stories.length === 1 ? 'A story featuring this place' : 'Stories featuring this place'}
            </h2>
            <p style={{
              fontSize: '14px',
              color: '#888',
              marginBottom: '18px',
            }}>
              Go deeper into the history and character of this stop
            </p>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
              gap: '14px',
            }}>
              {hiddenLast(stories).map((story) => (
                <a
                  key={story.id}
                  href={`/story/${story.slug}`}
                  rel={story.noindex ? 'nofollow' : undefined}
                  style={{
                    background: '#fff',
                    borderRadius: '12px',
                    overflow: 'hidden',
                    textDecoration: 'none',
                    border: '1.5px solid #e8e6e1',
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    minHeight: '110px',
                  }}
                >
                  {/* Image or coral fallback block */}
                  {hasHeroImage(story) ? (
                    <div style={{
                      width: '110px',
                      flexShrink: 0,
                      background: `#f0ebe4 url(${heroImage(story, 320)}) center/cover no-repeat`,
                    }}
                    role="img"
                    aria-label={story.hero_image_alt || story.title}
                    />
                  ) : (
                    <div style={{
                      width: '110px',
                      flexShrink: 0,
                      background: 'linear-gradient(135deg, #ff6b5b 0%, #ff8a7a 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '10px',
                    }}>
                      <span style={{
                        fontFamily: "'Fraunces', serif",
                        fontSize: '11px',
                        fontWeight: 700,
                        color: '#fff',
                        textTransform: 'uppercase',
                        letterSpacing: '1.5px',
                        textAlign: 'center',
                        lineHeight: 1.3,
                      }}>
                        {story.story_type || 'Story'}
                      </span>
                    </div>
                  )}

                  {/* Card body */}
                  <div style={{
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: '4px',
                    minWidth: 0,
                    flex: 1,
                  }}>
                    {story.story_type && hasHeroImage(story) && (
                      <div style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: '#ff6b5b',
                        textTransform: 'uppercase',
                        letterSpacing: '1px',
                      }}>
                        {story.story_type}
                      </div>
                    )}
                    <div style={{
                      fontFamily: "'Fraunces', serif",
                      fontSize: '16px',
                      fontWeight: 700,
                      color: '#1a1a2e',
                      lineHeight: 1.25,
                    }}>
                      {(story.title || '').trim()}
                    </div>
                    <div style={{
                      fontSize: '12px',
                      color: '#888',
                      marginTop: '2px',
                    }}>
                      {story.author_name && <span>{story.author_name}</span>}
                      {story.author_name && story.reading_time_minutes ? ' · ' : ''}
                      {story.reading_time_minutes && (
                        <span>{story.reading_time_minutes} min read</span>
                      )}
                    </div>
                  </div>
                </a>
              ))}
            </div>
          </section>
        )}

        <InArticleAd />

        {relatedPois.length > 0 && (
          <section style={{ marginTop: '48px', marginBottom: '60px' }}>
            <h2 style={{
              fontFamily: "'Fraunces', serif",
              fontSize: 'clamp(22px, 4.5vw, 24px)',
              fontWeight: 800,
              color: '#1a1a2e',
              marginBottom: '6px',
            }}>{nearbyIsGeo ? 'Nearby' : (tags.length > 0 ? 'Related Stops' : `More ${categoryLabel} Stops`)}</h2>
            <p style={{
              fontSize: '14px',
              color: '#888',
              marginBottom: '18px',
            }}>
              {nearbyIsGeo
                ? 'The closest stops worth working into your route'
                : tags.length > 0
                  ? 'Places that share the most in common with this one'
                  : `Other ${categoryLabel.toLowerCase()} stops on the route`}
            </p>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: '14px',
            }}>
              {relatedPois.map((rp) => {
                const rpColor = getCategoryColor(rp.category);
                const rpSlug = rp.slug || toSlug(rp.name);
                const distanceLabel = formatDistance(rp.distance_miles);
                return (
                  <a
                    key={rp.slug || rp.id}
                    href={`/poi/${rpSlug}`}
                    rel={placeRel(`/poi/${rpSlug}`, hidden)}
                    style={{
                      background: '#fff',
                      borderRadius: '12px',
                      padding: '18px',
                      textDecoration: 'none',
                      border: '1.5px solid #e8e6e1',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      justifyContent: 'space-between',
                    }}>
                      <span style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        minWidth: 0,
                      }}>
                        <span style={{
                          width: '8px', height: '8px',
                          borderRadius: '50%',
                          background: rpColor,
                          flexShrink: 0,
                        }} />
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: rpColor,
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                        }}>{rp.category}</span>
                      </span>
                      {distanceLabel && (
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: '#aaa',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}>{distanceLabel}</span>
                      )}
                    </div>
                    <div style={{
                      fontFamily: "'Fraunces', serif",
                      fontSize: '15px',
                      fontWeight: 700,
                      color: '#1a1a2e',
                      lineHeight: 1.3,
                    }}>{rp.name}</div>
                    {rp.tagline && (
                      <div style={{
                        fontSize: '13px',
                        color: '#888',
                        lineHeight: 1.4,
                      }}>{rp.tagline}</div>
                    )}
                  </a>
                );
              })}
            </div>
          </section>
        )}

        {nearbyMarkers.length > 0 && (
          <section style={{ marginTop: '4px', marginBottom: '60px' }}>
            <h2 style={{
              fontFamily: "'Fraunces', serif",
              fontSize: 'clamp(22px, 4.5vw, 24px)',
              fontWeight: 800,
              color: '#1a1a2e',
              marginBottom: '6px',
            }}>Historical markers nearby</h2>
            <p style={{
              fontSize: '14px',
              color: '#888',
              marginBottom: '18px',
            }}>Roadside plaques and monuments within a short detour</p>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: '14px',
            }}>
              {nearbyMarkers.map((m) => {
                const distanceLabel = formatDistance(m.distance_miles);
                const context = m.city
                  ? (m.state && m.state !== poi.state ? `${m.city}, ${m.state}` : m.city)
                  : (m.state && m.state !== poi.state ? m.state : null);
                return (
                  <a
                    key={m.slug}
                    href={`/marker/${m.slug}`}
                    rel={markersHidden.has(m.slug) ? 'nofollow' : undefined}
                    style={{
                      background: '#fff',
                      borderRadius: '12px',
                      padding: '18px',
                      textDecoration: 'none',
                      border: '1.5px solid #e8e6e1',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      justifyContent: 'space-between',
                    }}>
                      <span style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        minWidth: 0,
                      }}>
                        <span style={{
                          width: '8px', height: '8px',
                          borderRadius: '50%',
                          background: '#9D4EDD',
                          flexShrink: 0,
                        }} />
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: '#9D4EDD',
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                        }}>Marker</span>
                      </span>
                      {distanceLabel && (
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: '#aaa',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}>{distanceLabel}</span>
                      )}
                    </div>
                    <div style={{
                      fontFamily: "'Fraunces', serif",
                      fontSize: '15px',
                      fontWeight: 700,
                      color: '#1a1a2e',
                      lineHeight: 1.3,
                    }}>{m.name}</div>
                    {context && (
                      <div style={{
                        fontSize: '13px',
                        color: '#888',
                        lineHeight: 1.4,
                      }}>{context}</div>
                    )}
                  </a>
                );
              })}
            </div>
          </section>
        )}

        {/* Link to this place's county guide (every place and marker in the county). */}
        {countyHref(poi.state, poi.county) && (
          <div style={{ marginBottom: '60px' }}>
            <a
              href={countyHref(poi.state, poi.county)}
              style={{ color: '#FF6B6B', fontWeight: 600, fontSize: '15px', textDecoration: 'none' }}
            >
              Everything in {countyLabel(poi.county, poi.state)} →
            </a>
          </div>
        )}
      </div>

      <footer style={{
        background: '#1a1a2e',
        padding: '40px 20px',
        textAlign: 'center',
      }}>
        <div style={{
          fontFamily: "'Fraunces', serif",
          fontSize: '20px',
          fontWeight: 800,
          color: '#ff6b5b',
          marginBottom: '8px',
        }}>Open Road Guide</div>
        <p style={{
          fontSize: '13px',
          color: 'rgba(255,255,255,0.35)',
          maxWidth: '400px',
          margin: '0 auto',
        }}>Built with love for the open road.</p>
      </footer>
    </div>
  );
}

function InfoChip({ icon, label, value }) {
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      background: 'rgba(255,255,255,0.08)',
      border: '1px solid rgba(255,255,255,0.12)',
      borderRadius: '10px',
      padding: '8px 14px',
    }}>
      <span style={{ fontSize: '14px' }}>{icon}</span>
      <div>
        <div style={{
          fontSize: '10px',
          color: 'rgba(255,255,255,0.4)',
          textTransform: 'uppercase',
          letterSpacing: '0.5px',
          fontWeight: 600,
        }}>{label}</div>
        <div style={{
          fontSize: '13px',
          color: '#fff',
          fontWeight: 600,
        }}>{value}</div>
      </div>
    </div>
  );
}

function InfoCard({ icon, label, value }) {
  return (
    <div style={{
      background: '#fff',
      borderRadius: '12px',
      padding: '16px',
      border: '1.5px solid #e8e6e1',
      display: 'flex',
      alignItems: 'flex-start',
      gap: '12px',
    }}>
      <span style={{
        fontSize: '20px',
        flexShrink: 0,
        marginTop: '2px',
      }}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: '11px',
          fontWeight: 600,
          color: '#aaa',
          textTransform: 'uppercase',
          letterSpacing: '0.5px',
          marginBottom: '4px',
        }}>{label}</div>
        <div style={{
          fontSize: '15px',
          fontWeight: 600,
          color: '#1a1a2e',
          lineHeight: 1.4,
          wordBreak: 'break-word',
        }}>{value}</div>
      </div>
    </div>
  );
}
