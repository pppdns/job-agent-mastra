/**
 * The local CV generator's import page for a job (`CV_GENERATOR_URL`), or null when the link
 * is off: unset, or not an http(s) URL. The generator previews and asks before importing.
 */
export function tailorCvUrl(generatorUrl: string | undefined, jobId: string): string | null {
  if (!generatorUrl) return null;
  let base: URL;
  try {
    base = new URL(generatorUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;
  const url = new URL(`${base.pathname.replace(/\/+$/, "")}/jobs/import`, base.origin);
  url.searchParams.set("id", jobId);
  return url.toString();
}
