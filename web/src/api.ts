import type { User } from '../../shared/types.ts';

export class ApiError extends Error {
  code: string;
  constructor(message: string, code: string) { super(message); this.code = code; }
}

const KEY = 'krikbuzz.session';
export interface Session { token: string; user: User }
export const loadSession = (): Session | null => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
};
export const saveSession = (session: Session | null) => {
  if (session) localStorage.setItem(KEY, JSON.stringify(session));
  else localStorage.removeItem(KEY);
};

/** One place for every request, so every failure ends up as a sentence the UI can show. */
export async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const session = loadSession();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(session ? { authorization: `Bearer ${session.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError('No connection. Check your network and try again.', 'NETWORK');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && session) window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(data?.error ?? 'The server is not responding. Try again in a moment.', data?.code ?? 'SERVER');
  }
  return data as T;
}
