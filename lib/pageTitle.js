// Page titles for search results. The site name goes on the end only when the
// whole title still fits in about 60 characters. Past that, search engines cut
// it off, so the page's own title goes out alone.
export const SITE = 'Open Road Guide';
export const TITLE_MAX = 60;

export function pageTitle(title) {
  const full = `${title} | ${SITE}`;
  return full.length <= TITLE_MAX ? full : title;
}
