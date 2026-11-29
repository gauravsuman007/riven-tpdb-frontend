/**
 * Why a library file cannot be played, in the server's own words.
 *
 * A video element -- ours or ExoPlayer's -- can only say "it did not work",
 * and a provider that has deleted a release looks like endless buffering. The
 * backend knows the reason (and starts a TorBox re-cache when asked).
 */
export type Availability = {
    playable: boolean;
    state: string;
    message: string;
    progress: number | null;
};

/** Null when it could not be asked in time: never block playback on this. */
export async function availability(itemId: number, part = 0, timeoutMs = 30_000): Promise<Availability | null> {
    try {
        const response = await fetch(`/api/native/status/${itemId}?part=${part}`, {
            signal: AbortSignal.timeout(timeoutMs)
        });
        return response.ok ? ((await response.json()) as Availability) : null;
    } catch {
        return null;
    }
}
