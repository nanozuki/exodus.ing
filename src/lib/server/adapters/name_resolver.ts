import { z } from 'zod';
import { throwError } from '#lib/errors.js';

/** Use cases declare `nameResolver: NameResolver` in their `deps`; tests supply fixed records. */
export interface NameResolver {
  /** Returns the raw data of each TXT record of `domain`, or `[]` when it has none; lookup failures throw. */
  resolveTxt(domain: string): Promise<string[]>;
}

const dnsResponseSchema = z.object({
  Status: z.number(),
  Answer: z.array(z.object({ data: z.string() })).optional(),
});

/**
 * Resolves `domain`'s TXT records via Cloudflare DNS-over-HTTPS (`1.1.1.1`).
 *
 * - Returns raw answer `data` as provided by Cloudflare (including quoting/chunking), without answer-type filtering.
 * - Returns `[]` for NXDOMAIN (DNS status 3) or responses without answers.
 * - Throws `EXTERNAL_API_ERROR` on non-2xx HTTP, other nonzero DNS statuses, or malformed response shapes; network and JSON parse errors propagate.
 */
export async function resolveTxt(domain: string): Promise<string[]> {
  const url = `https://1.1.1.1/dns-query?name=${domain}&type=TXT`;
  const response = await fetch(url, {
    headers: { accept: 'application/dns-json' },
  });
  if (!response.ok) {
    return throwError('EXTERNAL_API_ERROR', { operation: 'DNS 查询', message: `HTTP 状态码：${response.status}` });
  }
  const parsed = dnsResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    return throwError('EXTERNAL_API_ERROR', { operation: 'DNS 查询', message: '响应格式错误' });
  }
  const json = parsed.data;
  if (json.Status === 3) return [];
  if (json.Status !== 0) {
    return throwError('EXTERNAL_API_ERROR', { operation: 'DNS 查询', message: `状态码：${json.Status}` });
  }
  return json.Answer?.map((record) => record.data) ?? [];
}

/** Production `NameResolver`; request entry points supply it as `deps.nameResolver`. */
export const nameResolver: NameResolver = { resolveTxt };
