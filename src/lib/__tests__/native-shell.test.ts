/**
 * Pins the SHAPE of what the page hands the Mux Shell app, because that is
 * the part no server-side check can see (see the external-player
 * VERIFICATION note in AGENTS.md): downloads go over as a resolve URL, never
 * a media URL; folders nest under the section; and a played video carries
 * its own download descriptor so the shell's player can offer "Download".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadDirect, downloadLibrary, shellPlayDirect } from "$lib/native-shell";

let enqueued: string[] = [];
let played: string[] = [];

beforeEach(() => {
    enqueued = [];
    played = [];
    vi.stubGlobal("location", { pathname: "/app/riven/details/media/5" });
    vi.stubGlobal("window", {
        MuxNative: {
            version: () => 1,
            defaultPlayer: () => "builtin",
            enqueue: (json: string) => (enqueued.push(json), '["x"]'),
            play: (json: string) => (played.push(json), true)
        }
    });
});

afterEach(() => vi.unstubAllGlobals());

describe("Mux Shell hand-off", () => {
    it("queues a library title by resolve URL, under Library/<title>", () => {
        expect(downloadLibrary(862, "Drive", "/poster.webp")).toBe(true);
        const req = JSON.parse(enqueued[0]);
        expect(req.app).toBe("riven");
        expect(req.key).toBe("media:862");
        expect(req.folder).toEqual(["Library", "Drive"]);
        expect(req.section).toBe("library");
        expect(req.resolve).toBe("/api/native/download/media/862");
        expect(JSON.stringify(req)).not.toMatch(/\/Videos\/|\/direct-play\//);
    });

    it("queues a web link under Web links/<site>/<title>", () => {
        downloadDirect({ site: "hs", videoId: "abc", title: "Clip", addon: "tubescraper", siteName: "hornysimp" });
        const req = JSON.parse(enqueued[0]);
        expect(req.folder).toEqual(["Web links", "hornysimp", "Clip"]);
        expect(req.section).toBe("web");
        expect(req.resolve).toMatch(/^\/api\/native\/download\/direct\?/);
        expect(req.resolve).toContain("addon=tubescraper");
    });

    it("puts OnlyFans in its own section grouped by performer", () => {
        downloadDirect({ site: "of", videoId: "1", title: "Post", addon: "onlyfans", performer: "someone" });
        const req = JSON.parse(enqueued[0]);
        expect(req.folder).toEqual(["OnlyFans", "someone", "Post"]);
        expect(req.section).toBe("onlyfans");
    });

    it("plays a scraped video with its declared type and a download descriptor", () => {
        expect(
            shellPlayDirect({ src: "/api/v1/x/t/v.m3u8", title: "Clip", mimeType: "application/vnd.apple.mpegurl", site: "hs", videoId: "abc", addon: "tubescraper" })
        ).toBe(true);
        const req = JSON.parse(played[0]);
        expect(req.parts).toHaveLength(1);
        expect(req.parts[0].mime).toBe("application/vnd.apple.mpegurl");
        expect(req.download.resolve).toMatch(/^\/api\/native\/download\/direct\?/);
    });
});
