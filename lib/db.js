// Server-side database access for page rendering.
//
// Two jobs:
//   1. One shared Supabase client with a request timeout. Without it a slow
//      database held a page render open until Netlify's 30-second function
//      limit and the visitor (or Googlebot) got a 504.
//   2. need(): turn a failed query into a thrown error instead of an empty
//      result. Pages used to read `const { data } = await ...`, ignore the
//      error, and treat "the database timed out" as "this page doesn't
//      exist": they rendered "Page not found" / "Story not found" and that
//      empty page was then cached for an hour. A thrown error instead makes
//      Next keep serving the last good copy of the page (when it has one)
//      and otherwise answer with an error status, which tells search engines
//      to come back later rather than to drop the page.
import { createClient } from '@supabase/supabase-js';

const TIMEOUT_MS = 8000;

function fetchWithTimeout(input, init = {}) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
}

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchWithTimeout },
  }
);

export class DbUnavailableError extends Error {
  constructor(what, cause) {
    super(`Database unavailable (${what}): ${cause?.message || cause}`);
    this.name = 'DbUnavailableError';
  }
}

// Return the data of a Supabase result, or throw if the query failed.
// A query that succeeded and found nothing returns null/[] as before.
export function need(res, what = 'query') {
  if (res?.error) throw new DbUnavailableError(what, res.error);
  return res?.data ?? null;
}
