import { settings } from '../manager/services/settings';
import { AuthPrincipal } from '../types';
import { findTokenByRaw, touchToken } from './store';

/**
 * Public routes when protection is enabled.
 *
 * Every entry is deliberate:
 * - login/status/setup: needed to sign in (setup only works while no account
 *   exists — the endpoint returns 409 afterwards);
 * - the ESP32 OTA download: the firmware has no way to send a token, and a
 *   firmware binary is not a secret;
 * - Swagger: a documentation page with no data; every call it makes is
 *   authenticated like any other.
 * OPTIONS is always let through so CORS preflight works.
 */
const PUBLIC_ROUTES: { method: string; path: string }[] = [
    { method: 'GET', path: '/api/auth/status' },
    { method: 'POST', path: '/api/auth/login' },
    { method: 'POST', path: '/api/auth/setup' },
];

const FIRMWARE_PATH = /^\/api\/echo\/[^/]+\/latest\/firmware\.bin$/;

/**
 * Echo screen bundles. The device polls and posts these with nothing but its
 * MAC (`X-Echo-Mac`) — like the OTA download it has no way to send a token, and
 * it is the same trust model as the WebSocket bridge on 9303 (unauthenticated,
 * LAN). The variable batch is a **POST** (`{paths:[…]}`): a query string has a
 * URL budget that a full batch overflows, and the paths past the cut were never
 * asked for. GET stays accepted for the same shape (manual calls, older
 * firmware). Method-scoped on purpose: publishing a bundle (`PUT /ui`,
 * `PUT /ui/html`) and rolling back stay authenticated, so an attacker on the
 * LAN still cannot replace what a panel shows.
 */
const DEVICE_UI_READ = /^\/api\/echo\/[^/]+\/ui(\/rev|\/vars)?$/;
/** The same `/ui/vars` route, posted with its batch in the body. */
const DEVICE_UI_VARS = /^\/api\/echo\/[^/]+\/ui\/vars$/;
const DEVICE_UI_ACTIONS = /^\/api\/echo\/[^/]+\/ui\/actions$/;

export function isPublicRoute(method: string, path: string): boolean {
    const m = (method ?? 'GET').toUpperCase();
    const p = (path ?? '').replace(/\/+$/, '') || '/';

    if (m === 'OPTIONS') return true;
    if (p === '/api-docs' || p.startsWith('/api-docs/')) return true;
    if (m === 'GET' && FIRMWARE_PATH.test(p)) return true;
    if (m === 'GET' && DEVICE_UI_READ.test(p)) return true;
    // The batch arrives in a POST body (see DEVICE_UI_VARS above).
    if (m === 'POST' && DEVICE_UI_VARS.test(p)) return true;
    if (m === 'POST' && DEVICE_UI_ACTIONS.test(p)) return true;

    return PUBLIC_ROUTES.some((r) => r.method === m && r.path === p);
}

export function readBearerToken(headers: any): string | null {
    const raw = headers?.authorization ?? headers?.Authorization;
    if (typeof raw !== 'string') return null;
    const match = raw.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

/**
 * The only routes that also accept `?token=`. A `<img>` (or `<video>`) cannot
 * send a header, and the live camera view *is* an `<img>` pointing at a stream —
 * the same convention the browser chat socket uses. The second one is
 * `vision-feed`'s relay: cv2 opens the URL and cannot send a header either.
 * Deliberately narrow: a token in a URL ends up in access logs, so nothing else
 * accepts one.
 */
const TOKEN_IN_QUERY_ROUTES: RegExp[] = [
    /^\/api\/devices\/[^/]+\/stream$/,
    /^\/api\/vision\/feeds\/[^/]+\/stream$/,
];

export function acceptsTokenInQuery(method: string, path: string): boolean {
    if ((method ?? 'GET').toUpperCase() !== 'GET') return false;
    const p = (path ?? '').replace(/\/+$/, '') || '/';
    return TOKEN_IN_QUERY_ROUTES.some((route) => route.test(p));
}

/** `?token=…` (a string, or the first of an array); null when absent. */
export function readQueryToken(query: any): string | null {
    const raw = query?.token;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function authenticateToken(
    raw: string
): Promise<AuthPrincipal | null> {
    if (!raw) return null;
    const record = await findTokenByRaw(raw);
    if (!record) return null;
    await touchToken(record);
    return {
        user: record.user,
        tokenId: record._id,
        name: record.name,
        kind: record.kind,
    };
}

/**
 * Single gate for the whole HTTP surface. Reads the live settings cache, so
 * turning `auth.enabled` on/off applies to the next request (no restart).
 */
export async function authGate(req: any, res: any, next: any) {
    if (!settings.auth?.enabled) return next();

    const path = req.path ?? (req.url ?? '').split('?')[0];
    if (isPublicRoute(req.method, path)) return next();

    const raw =
        readBearerToken(req.headers) ??
        (acceptsTokenInQuery(req.method, path)
            ? readQueryToken(req.query)
            : null);
    const principal = await authenticateToken(raw ?? '');
    if (!principal) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    req.user = principal;
    next();
}
