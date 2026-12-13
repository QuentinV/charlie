/**
 * Client-address helpers for the auth gate.
 *
 * Charlie runs in a Docker container on a bridge network with published ports:
 * an inbound LAN connection is DNAT'd by the kernel, which preserves the
 * original source address at the socket. The container therefore sees a
 * device's real `192.168.x` / `10.x` address, not the Docker gateway — that is
 * what lets the gate trust the local network. Host-originated calls and
 * container-to-container traffic arrive as `172.x`, which is private too.
 *
 * Caveat: this only holds while `:9300` is reached directly. Behind a reverse
 * proxy every request would carry the proxy's `172.x` address and look local,
 * so do not front the API with one without enabling `trust proxy` and reading
 * `X-Forwarded-For` from the trusted proxy only.
 */

/** Strip `[…]` and `::ffff:`; `''` when unknown. Mirrors `echo/identity.ts`. */
export function normalizeIp(raw?: string | null): string {
    let ip = String(raw ?? '').trim();
    if (ip.startsWith('[') && ip.endsWith(']')) {
        ip = ip.slice(1, -1);
    }
    if (ip.toLowerCase().startsWith('::ffff:')) {
        ip = ip.slice(7);
    }
    return ip;
}

/** IPv4 loopback/private/link-local: 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16. */
function ipv4Private(ip: string): boolean {
    const parts = ip.split('.');
    if (parts.length !== 4) return false;
    const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b] = octets;
    if (a === 127) return true; // loopback /8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // link-local /16
    return false;
}

/** IPv6 loopback, ULA (fc00::/7) and link-local (fe80::/10). */
function ipv6Private(ip: string): boolean {
    const x = ip.toLowerCase();
    if (x === '::1') return true; // loopback
    if (x.startsWith('fc') || x.startsWith('fd')) return true; // fc00::/7
    if (/^fe[89ab]/.test(x)) return true; // fe80::/10
    return false;
}

/** True when `ip` is a private, loopback or link-local address. */
export function isPrivateIp(ip: string): boolean {
    if (!ip) return false;
    return ip.includes(':') ? ipv6Private(ip) : ipv4Private(ip);
}

/** The caller's address: the raw socket peer, else Express `req.ip`. */
export function clientIp(req: any): string {
    return normalizeIp(req?.socket?.remoteAddress ?? req?.ip ?? '');
}

/** True when the request originates from the local network (or the host/containers). */
export function isLanClient(req: any): boolean {
    return isPrivateIp(clientIp(req));
}