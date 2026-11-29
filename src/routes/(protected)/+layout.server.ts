import type { LayoutServerLoad } from "./$types";
import { getLockState } from "$lib/server/app-lock";
import { listAddons, type AddonNav } from "$lib/addons";
import { getHiddenNav } from "$lib/server/nav-prefs";

export const load = (async ({ locals, fetch, request }) => {
    const lock = locals.user
        ? getLockState(locals.user.id)
        : { enabled: false, timeoutMinutes: 10 };

    /*
        The sidebar's add-on entries. Failing to reach the backend costs the
        add-on links and nothing else -- the rest of the navigation is static
        and must not disappear because one request did.
    */
    let addonNav: AddonNav[] = [];

    try {
        const result = await listAddons(fetch);

        if ("addons" in result) {
            addonNav = result.addons.addons
                .filter((addon) => addon.state === "ok" && addon.nav)
                .map((addon) => addon.nav as AddonNav);
        }
    } catch {
        addonNav = [];
    }

    return {
        user: locals.user,
        /*
            Where the multiplexer mounts this app. Only it knows: the prefix is
            stripped before the request gets here, and over the Internet address
            the browser's own path does not show it either.
        */
        muxBase: request.headers.get("x-mux-base") ?? "",
        addonNav,
        /*
            Loaded server-side rather than fetched by the sidebar, so a
            hidden entry is never rendered and then removed a frame later --
            which is what a client-side preference looks like on a slow
            first paint.
        */
        navHidden: locals.user ? getHiddenNav(locals.user.id) : [],
        /*
            Only what the client guard needs to run its own idle clock. Never
            the PIN or its hash: the guard covers the screen, and the PIN is
            checked by /api/lock/unlock, which is the one thing still done on
            the server.
        */
        appLock: {
            enabled: lock.enabled,
            timeoutMinutes: lock.timeoutMinutes
        }
    };
}) satisfies LayoutServerLoad;
