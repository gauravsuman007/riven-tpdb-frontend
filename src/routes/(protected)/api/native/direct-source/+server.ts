import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { env } from "$env/dynamic/private";
import { addonApi } from "$lib/addons";

/**
 * A scraped video (tube sites, OnlyFans) at its own origin, for the Mux
 * Shell app's player -- asked only when that app is going to play it
 * "straight from the source" (its Video route setting, or the route button).
 *
 * Answers `{route, reason}` in the shell's RouteOption shape. The add-on's
 * `/app_source` hands the URL WITH the headers it needs (ExoPlayer sends
 * them), and says when this skips a VPN that playback normally goes through;
 * the player puts that on screen. A VPN that is configured but down is a 503
 * from the add-on and "no direct route" here -- never a silent bypass.
 */
export const GET: RequestHandler = async ({ url, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const site = url.searchParams.get("site");
    const videoId = url.searchParams.get("videoId");
    const addon = url.searchParams.get("addon") ?? "";
    if (!site || !videoId) error(400, "site and videoId are required");

    const target =
        `${env.BACKEND_URL}${addonApi(addon)}/app_source` +
        `?site=${encodeURIComponent(site)}&video_id=${encodeURIComponent(videoId)}` +
        `&index=${encodeURIComponent(url.searchParams.get("index") ?? "0")}`;

    let payload: { url?: string | null; mime_type?: string | null; headers?: Record<string, string>; vpn_routed?: boolean; reason?: string | null; detail?: string };
    try {
        // Bounded: a site that has gone away hangs rather than refusing (see /direct-play).
        const response = await fetch(target, {
            headers: { "x-api-key": env.BACKEND_API_KEY ?? "" },
            signal: AbortSignal.timeout(10_000)
        });
        payload = await response.json().catch(() => ({}));
        // FastAPI's bare "Not Found" means the ROUTE is missing; the add-on's own
        // 404s say what could not be found and are passed through below.
        if (response.status === 404 && (!payload.detail || payload.detail === "Not Found")) {
            return json({ route: null, reason: "this add-on is too old to stream directly (update it)" });
        }
        if (!response.ok) {
            return json({ route: null, reason: payload.detail || `the add-on answered ${response.status}` });
        }
    } catch {
        return json({ route: null, reason: "the add-on did not answer in time" });
    }

    if (!payload.url) return json({ route: null, reason: payload.reason ?? "no direct link for this video" });

    let host = "source";
    try {
        host = new URL(payload.url).hostname.replace(/^www\./, "");
    } catch {
        /* keep generic */
    }

    return json({
        route: {
            id: "direct",
            label: host,
            note: payload.vpn_routed ? "skips the VPN" : null,
            parts: [
                {
                    url: payload.url,
                    mime: payload.mime_type ?? null,
                    headers: payload.headers ?? {}
                }
            ]
        },
        reason: null
    });
};
