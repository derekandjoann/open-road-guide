// Written openings for list pages (state, county and town). Each one answers
// what a visitor comes to that page to ask. Stored in public.page_intros so
// the text can be edited without a deploy. A page with no intro still works.
import { cache } from 'react';
import { db } from './db';

export const getPageIntro = cache(async (kind, slug) => {
  const { data, error } = await db
    .from('page_intros')
    .select('title, meta_description, body')
    .eq('kind', kind)
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error('page intro:', error.message);
    return null;
  }
  return data || null;
});

export const introStyles = {
  wrap: { maxWidth: '44rem', margin: '0 0 2.25rem' },
  p: { fontSize: '1.08rem', lineHeight: 1.7, color: '#2a2a3e', margin: '0 0 1rem' },
  h: { fontFamily: "'Fraunces', Georgia, serif", fontSize: '1.35rem', color: '#1a1a2e', margin: '1.5rem 0 0.6rem' },
};
