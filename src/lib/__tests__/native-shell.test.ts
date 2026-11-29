/**
 * Pins the SHAPE of what the page hands the Mux Shell app, because that is
 * the part no server-side check can see (see the external-player
 * VERIFICATION note in AGENTS.md): downloads go over as a resolve URL, never
 * a media URL; folders nest under the section; a played video carries its own
 * download descriptor; and an add-on's portable origin becomes a "direct"
 * route while the server URL stays the default parts.
 *
 * Run: npx tsx src/lib/__tests__/native-shell.test.ts
 */
import assert from "node:assert/strict";
import { downloadDirect, downloadLibrary, shellPlayDirect } from "../native-shell";

let enqueued: string[] = [];
let played: string[] = [];
const g = globalThis as Record<string, unknown>;

function reset() {
    enqueued = [];
    played = [];
    g.location = { pathname: "/app/riven/details/media/5" };
    g.window = {
        MuxNative: {
            version: () => 1,
            defaultPlayer: () => "builtin",
            enqueue: (json: string) => (enqueued.push(json), '["x"]'),
            play: (json: string) => (played.push(json), true)
        }
    };
}

function test(name: string, fn: () => void) {
    reset();
    fn();
    console.log(`ok - ${name}`);
}

test("library title goes by resolve URL, under Library/<title>", () => {
    assert.equal(downloadLibrary(862, "Drive", "/poster.webp"), true);
    const req = JSON.parse(enqueued[0]);
    assert.equal(req.app, "riven");
    assert.equal(req.key, "media:862");
    assert.deepEqual(req.folder, ["Library", "Drive"]);
    assert.equal(req.section, "library");
    assert.equal(req.resolve, "/api/native/download/media/862");
    assert.doesNotMatch(JSON.stringify(req), /\/Videos\/|\/direct-play\//);
});

test("web link nests under Web links/<site>/<title>", () => {
    downloadDirect({ site: "hs", videoId: "abc", title: "Clip", addon: "tubescraper", siteName: "hornysimp" });
    const req = JSON.parse(enqueued[0]);
    assert.deepEqual(req.folder, ["Web links", "hornysimp", "Clip"]);
    assert.equal(req.section, "library");
    assert.match(req.resolve, /^\/api\/native\/download\/direct\?/);
    assert.ok(req.resolve.includes("addon=tubescraper"));
});

test("OnlyFans gets its own section, grouped by performer", () => {
    g.location = { pathname: "/x/onlyfans/some.one" };
    downloadDirect({ site: "of", videoId: "1", title: "Post", addon: "onlyfans", performer: "someone" });
    const req = JSON.parse(enqueued[0]);
    assert.deepEqual(req.folder, ["OnlyFans", "someone", "Post"]);
    assert.equal(req.section, "onlyfans");
    assert.equal(req.meta.performer, "someone");
    assert.equal(req.meta.creator, "some.one");
});

test("scraped video keeps its type, carries a download, and no direct route unless offered", () => {
    shellPlayDirect({ src: "/api/v1/x/t/v", title: "Clip", mimeType: "application/vnd.apple.mpegurl", site: "hs", videoId: "abc", addon: "tubescraper" });
    const req = JSON.parse(played[0]);
    assert.equal(req.parts[0].mime, "application/vnd.apple.mpegurl");
    assert.match(req.download.resolve, /^\/api\/native\/download\/direct\?/);
    assert.deepEqual(req.routes, []);
    // Not looked up eagerly: the shell asks only when it will play direct.
    assert.match(req.directResolve, /^\/api\/native\/direct-source\?site=hs&videoId=abc&addon=tubescraper$/);
});

test("a portable origin becomes the direct route; the server URL stays the default", () => {
    shellPlayDirect({
        src: "/api/v1/x/t/v",
        title: "Clip",
        site: "hs",
        videoId: "abc",
        direct: { url: "https://cdn.example.com/v.mp4", headers: { Referer: "https://example.com/" } }
    });
    const req = JSON.parse(played[0]);
    assert.equal(req.parts[0].url, "/api/v1/x/t/v");
    assert.equal(req.routes[0].id, "direct");
    assert.equal(req.routes[0].label, "cdn.example.com");
    assert.equal(req.routes[0].parts[0].headers.Referer, "https://example.com/");
    assert.equal(req.directUnavailable, null);
});

import { serverTime } from "../utils/progress-clock";

test("progress timestamps are moved onto the server's clock", () => {
    // Phone 30 s slow: an entry stamped "now" on the phone is "now" on the server.
    assert.equal(serverTime(1_000_000 - 30_000, 1_000_000 - 30_000, 1_000_000), 1_000_000);
    // Queued offline an hour ago, phone clock correct: stays an hour old.
    assert.equal(serverTime(1_000_000 - 3_600_000, 1_000_000, 1_000_000), 1_000_000 - 3_600_000);
    // No header (an older shell): taken as current rather than dropped.
    assert.equal(serverTime(5, null, 1_000_000), 1_000_000);
});

import { mountRequest, setShellBase } from "../native-shell";

test("behind the multiplexer at bare paths, the server's mount names the app and prefixes every URL", () => {
    g.location = { pathname: "/details/tpdb/movie/x" };
    setShellBase("/app/riven");
    downloadLibrary(862, "Drive", "/poster.webp");
    const req = JSON.parse(enqueued[0]);
    assert.equal(req.app, "riven");
    assert.equal(req.resolve, "/app/riven/api/native/download/media/862");
    assert.equal(req.poster, "/app/riven/poster.webp");
    const play = mountRequest({
        parts: [{ url: "/Videos/a/stream.mp4" }, { url: "https://cdn.example.com/v" }],
        statusUrl: "/api/native/status/1",
        routes: [{ id: "direct", parts: [{ url: "/app/riven/x" }] }]
    });
    assert.deepEqual(play.parts.map((p) => p.url), ["/app/riven/Videos/a/stream.mp4", "https://cdn.example.com/v"]);
    assert.equal(play.statusUrl, "/app/riven/api/native/status/1");
    assert.equal(play.routes[0].parts[0].url, "/app/riven/x");
    setShellBase("https://evil/app/x");
    assert.equal(mountRequest({ resolve: "/a" }).resolve, "/a");
    setShellBase("");
});

import { creatorDetails, titleDetails } from "../server/native-meta";

test("download details carry names, never performer pictures", () => {
    const d = titleDetails(
        { title: "item", poster_path: "/p.webp", genres: ["g"] },
        { title: "T", duration: 5000, rating: 0, site: { name: "S", parent: { name: "N" } }, tags: [{ name: "a" }],
          performers: [{ name: "P", image: "https://x/p.jpg", face: "https://x/f.jpg" }], directors: [{ name: "D" }], poster: "https://x/poster.jpg" },
        { imdb_rating: 7.1, imdb_votes: 10 },
        { backdrop: "/art/wide?u=z", cast: [] }
    );
    assert.deepEqual([d.title, d.runtime, d.rating, d.studio, d.network, d.imdbRating], ["T", 5000, null, "S", "N", 7.1]);
    assert.deepEqual([d.tags, d.cast, d.directors], [["a"], ["P"], ["D"]]);
    assert.doesNotMatch(JSON.stringify(d), /p\.jpg|f\.jpg/);
    const c = creatorDetails({ handle: "h", display_name: "Name", avatar_url: "/a", videos_count: 1200 });
    assert.equal(c.poster, "/a");
    assert.deepEqual(c.facts, [{ label: "Videos", value: "1,200" }]);
});
