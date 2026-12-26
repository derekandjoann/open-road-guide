// Server component: fetch stories + states up front so the cards and chips ship
// as real HTML, then hand off to the interactive client layer. Metadata lives
// here now — the correct title is in the markup, not patched in after load.
import { db as supabase, need } from '../../lib/db';
import StoriesClient from './StoriesClient';

// Rebuilt in the background at most every six hours, so new content appears
// here without a manual deploy.
export const revalidate = 21600;


const TITLE = 'Stories | Open Road Guide';
const DESC =
  'What happened at the places you drive past, with the sources for each story.';
const URL = 'https://openroadguide.com/stories';

export const metadata = {
  title: { absolute: TITLE },
  description: DESC,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESC, type: 'website', url: URL },
};

export default async function StoriesPage() {
  const [{ data: storyData }, { data: stateData }] = await Promise.all([
    supabase
      .from('stories')
      .select('id, slug, title, subtitle, story_type, excerpt, reading_time_minutes, published_at, created_at, featured, hero_image_alt, hero_image_url, hero_image_public_id, author_name, state, noindex, story_pois(pois(longitude, latitude))')
      .eq('published', true)
      // Stories kept out of search are listed last.
      .order('noindex', { ascending: true })
      .order('published_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase.from('states').select('slug, name').eq('published', true).order('sort_order', { ascending: true }),
  ]);

  const rows = storyData || [];
  const present = new Set(rows.map((s) => s.state).filter(Boolean));
  const options = (stateData || []).filter((s) => present.has(s.name));

  return <StoriesClient initialStories={rows} initialStateOptions={options} />;
}
