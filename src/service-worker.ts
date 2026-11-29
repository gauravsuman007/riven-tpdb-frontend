// Disables access to DOM typings like `HTMLElement` which are not available
// inside a service worker and instantiates the correct globals
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Ensures that the `$service-worker` import has proper type definitions
/// <reference types="@sveltejs/kit" />
// Only necessary if you have an import from `$env/static/public`
/// <reference types="../.svelte-kit/ambient.d.ts" />

import { build, files, version } from "$service-worker";

const self = globalThis.self as unknown as ServiceWorkerGlobalScope;

const CACHE = `cache-${version}`;
const EXTERNAL_IMAGES_CACHE = `external-images-${version}`;
const ASSETS = [...build, ...files];

const IMAGE_DOMAINS = [
    "tmdb.org",
    "themoviedb.org",
    "anilist.co",
    "s4.anilist.co",
    "cdn.anilist.co"
];

const IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|webp|gif|svg|avif|bmp)$/i;

const CACHE_CONFIG = {
    maxAge: 24 * 60 * 60 * 1000,
    maxEntries: 1000
};

function isImageRequest(request: Request, url: URL): boolean {
    const acceptHeader = request.headers.get("accept");
    const hasImageAccept = acceptHeader?.includes("image/");
    const hasImageExtension = IMAGE_EXTENSIONS.test(url.pathname);

    return Boolean(hasImageAccept || hasImageExtension);
}

function isExternalImageDomain(url: URL): boolean {
    return IMAGE_DOMAINS.some((domain) => url.hostname.includes(domain));
}

async function handleExternalImageRequest(request: Request): Promise<Response> {
    const imageCache = await caches.open(EXTERNAL_IMAGES_CACHE);
    const cachedResponse = await imageCache.match(request);

    if (cachedResponse) {
        const cacheDate = cachedResponse.headers.get("sw-cache-date");
        if (cacheDate) {
            const age = Date.now() - parseInt(cacheDate, 10);
            if (age < CACHE_CONFIG.maxAge) {
                return cachedResponse;
            }
        } else {
            return cachedResponse;
        }
    }

    try {
        const response = await fetch(request, { mode: "no-cors" });

        if (!(response instanceof Response)) {
            throw new Error("Invalid response from fetch");
        }

        if (response.type === "opaque" || response.status === 200) {
            if (response.type === "opaque") {
                await imageCache.put(request, response.clone());
            } else {
                const responseToCache = response.clone();
                const headers = new Headers(responseToCache.headers);
                headers.set("sw-cache-date", Date.now().toString());

                const cachedResponse = new Response(responseToCache.body, {
                    status: responseToCache.status,
                    statusText: responseToCache.statusText,
                    headers
                });

                await imageCache.put(request, cachedResponse);
            }

            await maintainCacheSize(imageCache);
        }

        return response;
    } catch (err) {
        console.error(`Failed to fetch external image from ${request.url}:`, err);

        if (cachedResponse) {
            return cachedResponse;
        }

        throw err;
    }
}

async function maintainCacheSize(cache: Cache): Promise<void> {
    try {
        const keys = await cache.keys();
        if (keys.length > CACHE_CONFIG.maxEntries) {
            const keysToDelete = keys.slice(0, keys.length - CACHE_CONFIG.maxEntries);
            await Promise.all(keysToDelete.map((key) => cache.delete(key)));
        }
    } catch (err) {
        console.error("Error maintaining cache size:", err);
    }
}

/*
    THIS ORIGIN IS SHARED. Behind the multiplexer every app is served from one
    address, and a bare path goes to whichever app is active. So a request for
    one of our files can be answered by ANOTHER app, with its own web page and
    a 200. This worker used to store that: installing while Stremio was active
    saved Stremio's page as every one of our scripts, and from then on no page
    here ran its JavaScript -- a library title showed "Request", buttons did
    nothing, and a normal reload never recovered.

    So: only our own build files are handled, a reply is stored or served only
    if it is really the kind of file asked for, and everything else (other
    apps, pages, API calls, video) is left alone.
*/
const OURS = new Set(ASSETS);

function isGenuine(pathname: string, response: Response): boolean {
    if (response.status !== 200) return false;

    const type = (response.headers.get("content-type") ?? "").toLowerCase();

    if (/\.m?js$/.test(pathname)) return type.includes("javascript");
    if (/\.css$/.test(pathname)) return type.includes("text/css");

    return !type.includes("text/html") || /\.html?$/.test(pathname);
}

async function handleAsset(request: Request, url: URL): Promise<Response> {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(url.pathname);

    if (cached) {
        if (isGenuine(url.pathname, cached)) return cached;
        await cache.delete(url.pathname);
    }

    let response = await fetch(request);

    // The browser's own cache may hold the wrong reply too: ask the server.
    if (!isGenuine(url.pathname, response)) response = await fetch(request.url, { cache: "reload" });

    if (isGenuine(url.pathname, response)) await cache.put(url.pathname, response.clone());

    return response;
}

self.addEventListener("install", (event) => {
    async function addFilesToCache(): Promise<void> {
        const cache = await caches.open(CACHE);
        const queue = [...ASSETS];

        async function worker(): Promise<void> {
            for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
                const response = await fetch(path, { cache: "reload" });

                // One wrong file fails the install: it is tried again later,
                // and the page works from the network until then.
                if (!isGenuine(path, response)) throw new Error(`Wrong reply for ${path}`);

                await cache.put(path, response);
            }
        }

        await Promise.all(Array.from({ length: 6 }, worker));
        await caches.open(EXTERNAL_IMAGES_CACHE);
        // Replace a broken predecessor now, not when every tab has closed.
        await self.skipWaiting();
    }

    event.waitUntil(addFilesToCache());
});

self.addEventListener("activate", (event) => {
    async function deleteOldCaches(): Promise<void> {
        const current = new Set([CACHE, EXTERNAL_IMAGES_CACHE]);
        const names = await caches.keys();

        await Promise.all(
            names
                // Only our own: other apps keep caches on this origin too.
                .filter((name) => /^(cache|external-images)-\d+$/.test(name) && !current.has(name))
                .map((name) => caches.delete(name))
        );
        await self.clients.claim();
    }

    event.waitUntil(deleteOldCaches());
});

self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET") return;

    const url = new URL(event.request.url);

    if (isExternalImageDomain(url) && isImageRequest(event.request, url)) {
        event.respondWith(handleExternalImageRequest(event.request));
        return;
    }

    if (url.origin === self.location.origin && OURS.has(url.pathname)) {
        event.respondWith(handleAsset(event.request, url));
    }

    // Anything else is not ours to answer or to keep.
});
