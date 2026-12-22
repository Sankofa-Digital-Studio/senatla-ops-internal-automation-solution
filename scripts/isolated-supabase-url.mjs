// Responsive setup uses a service role to create synthetic accounts. Never
// allow a hosted or arbitrary API destination for this mutating test harness.
export function assertIsolatedSupabaseUrl(url) {
  if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:54321\/?$/.test(url)) {
    throw new Error('Responsive tests require the isolated local Supabase URL http://127.0.0.1:54321.');
  }
}
