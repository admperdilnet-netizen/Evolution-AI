const requestBuckets = new Map<string, { count: number; expires: number }>();

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Read JSON incrementally so a request without Content-Length cannot force
 * the route to buffer an unbounded body before applying its size limit.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<JsonBodyResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\\d+$/.test(contentLength)) {
      return { ok: false, status: 400, error: "Solicitud inválida." };
    }
    if (Number(contentLength) > maxBytes) {
      return { ok: false, status: 413, error: "La solicitud es demasiado grande." };
    }
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: "Solicitud inválida." };

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "La solicitud es demasiado grande." };
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Solicitud inválida." };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The stream may already have been canceled.
    }
  }
}

// Best-effort per-instance throttling. Serverless instances do not share this
// map, so this is a safeguard—not a substitute for a distributed rate limiter.
export function rateLimit(request: Request, key: string, limit: number, windowMs = 60_000): boolean {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = (request.headers.get("x-real-ip") || forwarded || "unknown").slice(0, 100);
  const bucketKey = key + ":" + ip;
  const now = Date.now();

  for (const [existingKey, bucket] of requestBuckets) {
    if (bucket.expires <= now) requestBuckets.delete(existingKey);
  }
  const current = requestBuckets.get(bucketKey);
  if (current && current.expires > now) {
    if (current.count >= limit) return false;
    current.count += 1;
    return true;
  }
  requestBuckets.set(bucketKey, { count: 1, expires: now + windowMs });
  if (requestBuckets.size > 1_000) {
    const firstKey = requestBuckets.keys().next().value;
    if (firstKey) requestBuckets.delete(firstKey);
  }
  return true;
}
