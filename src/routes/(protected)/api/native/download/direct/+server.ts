import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { directPart, isPlaylist } from "$lib/server/native-shell";

/**
 * Fresh URL for a scraped video being downloaded: a new direct-play grant
 * each time the shell starts or resumes the transfer.
 *
 * A source that is a streaming PLAYLIST (hornysimp's signed HLS masters) is
 * refused with a 422 rather than handed over: the downloader saves bytes, and
 * the bytes of a playlist are a text file of segment URLs that expire.
 */
export const GET: RequestHandler = async ({ url, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const site = url.searchParams.get("site");
    const videoId = url.searchParams.get("videoId");
    if (!site || !videoId) error(400, "site and videoId are required");

    const part = directPart({
        site,
        videoId,
        title: url.searchParams.get("title") ?? "",
        addon: url.searchParams.get("addon") ?? "",
        index: url.searchParams.get("index") ?? "0"
    });

    if (await isPlaylist(fetch, part.url)) {
        error(422, "This video is a streaming playlist and cannot be saved as a file yet");
    }

    return json({
        parts: [{ url: part.url, filename: part.filename }],
        expires: Math.floor(Date.now() / 1000) + 6 * 3600
    });
};
