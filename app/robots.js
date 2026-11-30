const BASE = 'https://openroadguide.com';

// Crawlers that rendered the most pages in the 24 hours to Nov 30, 2026
// (Netlify observability), and what each is for. Every page a crawler opens
// that isn't in the page cache costs several database reads, and on Nov 26-30
// that crawl load used up the database's disk allowance and took the site
// down. Search engines and AI answer engines (which can send readers) stay
// allowed; SEO-tool crawlers and AI-training crawlers (which send nobody)
// are asked to stay out. Robots rules only work on crawlers that honour them;
// scrapers posing as ordinary browsers have to be handled by rate limits.
const BLOCKED = [
  'MJ12bot', // Majestic SEO backlink index
  'AhrefsBot', // Ahrefs SEO index
  'SemrushBot', // Semrush SEO index
  'DotBot', // Moz SEO index
  'ShapBot', // unidentified, 20,000+ requests a day
  'GoogleOther', // Google research/product crawls, not Search (Googlebot stays allowed)
  'meta-externalagent', // Meta AI training
  'Amazonbot', // Amazon AI training
  'GPTBot', // OpenAI training (OAI-SearchBot, which powers ChatGPT search, stays allowed)
  'CCBot', // Common Crawl, used for AI training
  'Bytespider', // ByteDance AI training
];

export default function robots() {
  return {
    rules: [
      { userAgent: BLOCKED, disallow: '/' },
      {
        userAgent: '*',
        allow: '/',
        // Noindex tools and data endpoints: nothing for a crawler to index,
        // and every hit is a live database query.
        disallow: ['/api/', '/search', '/near'],
      },
    ],
    sitemap: `${BASE}/sitemap.xml`,
    host: BASE,
  };
}
