/**
 * Derives an `e2e-` database suffix from a test title, bounded to the
 * 56-character provisioning limit.
 *
 * - Throws when the title yields an empty slug (no ASCII alphanumerics).
 * - Does not guarantee uniqueness; `globalSetup` rejects colliding titles.
 */
export function databaseSuffix(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 52)
    .replace(/-$/g, '');
  if (!slug) throw new Error(`Cannot derive a database name from: ${title}`);
  return `e2e-${slug}`;
}
