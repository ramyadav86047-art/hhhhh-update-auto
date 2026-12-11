/**
 * Defensive JSON parsing & fetch helpers for API requests.
 * Prevents "Unexpected token '<', '<!DOCTYPE ...' is not valid JSON" crashes
 * when a reverse proxy / Vite / server boot returns an HTML page (e.g. 502/504/404).
 */

export async function parseSafeJsonResponse<T = any>(
  res: Response
): Promise<{ data: T | null; error?: string; status: number }> {
  const status = res.status;
  try {
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      return {
        data: null,
        error: res.ok ? undefined : `Server returned empty response (HTTP ${status})`,
        status,
      };
    }

    const looksLikeHtml =
      trimmed.startsWith('<') ||
      trimmed.toLowerCase().includes('<!doctype') ||
      (contentType.includes('text/html') && !contentType.includes('application/json'));

    if (looksLikeHtml) {
      return {
        data: null,
        error:
          status >= 500 || status === 502 || status === 504
            ? `Backend server restarting or unreachable (HTTP ${status}). Retrying automatically...`
            : `Unexpected HTML response from server (HTTP ${status}). Please refresh or wait a moment.`,
        status,
      };
    }

    const parsed = JSON.parse(trimmed) as T;
    return {
      data: parsed,
      error: res.ok ? undefined : ((parsed as any)?.error || (parsed as any)?.message || `Request failed (HTTP ${status})`),
      status,
    };
  } catch (err: any) {
    return {
      data: null,
      error: `Invalid server response (HTTP ${status}): ${err?.message || 'JSON parse failed'}`,
      status,
    };
  }
}

export async function fetchSafeJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(input, init);
    if (!res.ok) return null;
    const parsed = await parseSafeJsonResponse<T>(res);
    return parsed.data;
  } catch {
    return null;
  }
}

export async function requestSafeJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await fetch(input, init);
    const parsed = await parseSafeJsonResponse<T>(res);
    return {
      ok: res.ok && parsed.data !== null,
      status: res.status,
      data: parsed.data,
      error: parsed.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.message || 'Network connection error. Backend may be restarting.',
    };
  }
}
