/**
 * A progress entry's `at` on the SERVER's clock.
 *
 * `at` was stamped by the phone. Compared raw against the store's
 * `updatedAt` (server clock), a phone running 20 s slow would have every
 * update after the first rejected as "older than what we have". The shell
 * sends its own clock at send time (`X-Client-Time`), so the skew is known
 * and removed; without the header the entry is taken as current.
 */
export function serverTime(at: number, clientNow: number | null, serverNow = Date.now()): number {
    if (!Number.isFinite(at)) return serverNow;
    if (clientNow === null || !Number.isFinite(clientNow)) return serverNow;
    return at + (serverNow - clientNow);
}
