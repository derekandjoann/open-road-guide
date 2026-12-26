// Which of these places are kept out of search results (pois.noindex)?
//
// Hidden places stay on the site and stay linked for visitors. Links to them
// carry rel="nofollow", which asks search engines to skip them and spend their
// visits on the pages we want read.
import { db } from './db';

// Every place slug linked from a piece of text: "[Name](/poi/some-slug)".
export function placeSlugsIn(...texts) {
  const slugs = [];
  for (const text of texts) {
    for (const m of (text || '').matchAll(/\]\(\/poi\/([a-z0-9-]+)/g)) slugs.push(m[1]);
  }
  return slugs;
}

// Returns a Set of the hidden slugs among those given. A small indexed read,
// skipped when there is nothing to look up. If it fails, the page still
// renders and the links are simply untagged until the next refresh.
export async function hiddenPlaces(slugs) {
  return hiddenSlugs('pois', slugs);
}

// The same question for historical markers (markers.noindex).
export async function hiddenMarkers(slugs) {
  return hiddenSlugs('markers', slugs);
}

// Stories kept out of search results go after the others on a page.
export function hiddenLast(rows) {
  return [...rows].sort((a, b) => Number(Boolean(a.noindex)) - Number(Boolean(b.noindex)));
}

async function hiddenSlugs(table, slugs) {
  const list = [...new Set((slugs || []).filter(Boolean))];
  if (list.length === 0) return new Set();
  try {
    // Highway pages can list hundreds of stops; ask in groups so the request
    // address stays short.
    const groups = [];
    for (let i = 0; i < list.length; i += 100) groups.push(list.slice(i, i + 100));
    const results = await Promise.all(
      groups.map((g) => db.from(table).select('slug').eq('noindex', true).in('slug', g))
    );
    const failed = results.find((r) => r.error);
    if (failed) throw failed.error;
    return new Set(results.flatMap((r) => (r.data || []).map((p) => p.slug)));
  } catch (err) {
    console.error(`hiddenPlaces: ${table} lookup failed:`, err?.message || err);
    return new Set();
  }
}

// rel value for a link: 'nofollow' for a hidden place, otherwise nothing.
export function placeRel(href, hidden) {
  if (!(hidden instanceof Set) || hidden.size === 0) return undefined;
  const m = /^\/poi\/([a-z0-9-]+)/.exec(href || '');
  return m && hidden.has(m[1]) ? 'nofollow' : undefined;
}
