// Image URL helper for Open Road Guide.
//
// Every image on the site goes through here. A record can carry two things:
//   - an image id in hero_image_public_id / thumbnail_public_id, of the form
//     openroadguide/<kind>/<slug> (originally a Cloudinary public_id)
//   - a legacy Supabase Storage URL (hero_image_url / thumbnail_url)
//
// Since December 2026 images are served as plain files from Supabase Storage
// (the public `media` bucket), not resized on the fly by Cloudinary: the free
// Cloudinary plan ran out of credits. Each image id has three pre-made WebP
// files, made from the Cloudinary original once by a script:
//
//   media/img/<kind>/<slug>-320.webp
//   media/img/<kind>/<slug>-800.webp
//   media/img/<kind>/<slug>-1600.webp
//
// Any requested width snaps up to one of those three sizes. A new image must
// get all three files before its id is written to a row (see the handoff in
// the project for the script), or the page shows a broken image.
//
// The legacy *_url path is served as the plain stored file. The old
// /render/image/ endpoint is no longer used: Supabase counts each of its
// resizes against a monthly limit.
//
// IMAGE_HOST is a one-line switch back to Cloudinary, kept only as an
// emergency rollback while the move settles.

const IMAGE_HOST = 'supabase'; // 'supabase' | 'cloudinary'

const STORAGE_BASE = 'https://nzqoynatrbmtxilhxsuc.supabase.co/storage/v1/object/public/media';
const WIDTHS = [320, 800, 1600];

const CLOUD_NAME = 'kkchilrx';
const CLOUDINARY_BASE = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload`;

// Smallest stored width that is at least the requested one; no width means
// the largest.
export function snapWidth(width) {
  if (!width) return WIDTHS[WIDTHS.length - 1];
  return WIDTHS.find((w) => w >= width) || WIDTHS[WIDTHS.length - 1];
}

// openroadguide/<kind>/<slug> -> .../media/img/<kind>/<slug>-<w>.webp
export function storageImageUrl(publicId, width) {
  const m = /^openroadguide\/([a-z0-9_-]+)\/(.+)$/.exec(publicId || '');
  if (!m) return '';
  const slug = m[2].replace(/\//g, '--');
  return `${STORAGE_BASE}/img/${m[1]}/${slug}-${snapWidth(width)}.webp`;
}

// Rollback path only (IMAGE_HOST = 'cloudinary').
export function cloudinaryUrl(publicId, width) {
  const t = ['f_auto', 'q_auto'];
  if (width) t.push(`w_${width}`, 'c_limit');
  return `${CLOUDINARY_BASE}/${t.join(',')}/${publicId}`;
}

// Legacy *_url values: an older version rewrote these to the on-the-fly
// render endpoint. Serve the stored file as it is; if a render URL was ever
// saved in a row, turn it back into the plain file URL.
export function supabaseRenderUrl(url) {
  if (!url) return '';
  return url.replace('/storage/v1/render/image/public/', '/storage/v1/object/public/').replace(/\?.*$/, '');
}

export function imageSrc(publicId, url, width) {
  if (publicId) {
    if (IMAGE_HOST === 'cloudinary') return cloudinaryUrl(publicId, width);
    const s = storageImageUrl(publicId, width);
    if (s) return s;
  }
  return supabaseRenderUrl(url);
}

// Record-based conveniences. Hero images live in hero_image_*; POI thumbnails
// (which also serve as the POI page hero) live in thumbnail_*.
export function heroImage(record, width = 1600) {
  return imageSrc(record?.hero_image_public_id, record?.hero_image_url, width);
}

export function thumbImage(record, width = 600) {
  return imageSrc(record?.thumbnail_public_id, record?.thumbnail_url, width);
}

export function hasHeroImage(record) {
  return Boolean(record?.hero_image_public_id || record?.hero_image_url);
}

export function hasThumbImage(record) {
  return Boolean(record?.thumbnail_public_id || record?.thumbnail_url);
}
