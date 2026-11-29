<script lang="ts">
    import OverlayPlayer from "$lib/components/media/overlay-player.svelte";
    import { player } from "$lib/stores/player.svelte";
    import AppLockGuard from "$lib/components/app-lock-guard.svelte";
    import TvPairPrompt from "$lib/components/tv-pair-prompt.svelte";
    import "@fontsource/oxanium/300.css";
    import "@fontsource/oxanium/400.css";
    import "@fontsource/oxanium/500.css";
    import "@fontsource/oxanium/600.css";
    import "@fontsource/oxanium/700.css";
    import "@fontsource/jetbrains-mono/latin.css";
    import "@fontsource/merriweather/latin.css";
    import oxanium400Woff2 from "@fontsource/oxanium/files/oxanium-latin-400-normal.woff2?url";
    import { afterNavigate, beforeNavigate } from "$app/navigation";
    import Sidebar from "$lib/components/sidebar.svelte";
    import { Toaster } from "$lib/components/ui/sonner/index.js";
    import { ModeWatcher } from "mode-watcher";
    import NProgress from "nprogress";
    import "../../app.css";
    import type { LayoutProps } from "./$types";
    import { SidebarStore, isMobileStore } from "$lib/stores/global.svelte";
    import { onMount, setContext } from "svelte";
    import { browser } from "$app/environment";
    import { onShellBack, registerWithShell, setShellBase } from "$lib/native-shell";
    import { deviceDownloads } from "$lib/stores/device-downloads.svelte";
    import Header from "$lib/components/header.svelte";
    import MobileNav from "$lib/components/mobile-nav.svelte";
    import { SearchStore } from "$lib/services/search-store.svelte";
    import { FilterStore } from "$lib/services/filter-store.svelte";

    let { data, children }: LayoutProps = $props();

    let mainContent: HTMLElement;

    /*
        Reopen a video the last load was interrupted mid-playback.

        A foldable being opened changes the screen geometry, which makes
        Android recreate the activity: the WebView is rebuilt on the start
        URL, so the route and the player both vanish and the viewer lands
        back on the home page. The store keeps a short-lived resume point for
        exactly that; see player.svelte.ts for the age window.
    */
    /*
        Set while the component initialises, not on mount: children mount first,
        and one that reads the phone's downloads needs the app's name already.
        Browser only -- on the server this module is shared by every request.
    */
    // svelte-ignore state_referenced_locally
    if (browser) setShellBase(data.muxBase);

    onMount(() => {
        player.restore();
        // The Mux Shell app caches how this app's downloads are shown offline.
        registerWithShell();
        const stopDownloads = deviceDownloads.start();
        onShellBack(() => {
            if (!player.current) return false;
            player.close();
            return true;
        });

        return stopDownloads;
    });

    const searchStore = new SearchStore();
    const filterStore = new FilterStore();

    NProgress.configure({
        showSpinner: false
    });
    beforeNavigate(() => {
        NProgress.start();
    });
    afterNavigate(() => {
        NProgress.done();
        if (mainContent) mainContent.scrollTop = 0;
    });

    setContext("sidebarStore", SidebarStore);
    setContext("ismobilestore", isMobileStore);
    setContext("searchStore", searchStore);
    setContext("filterStore", filterStore);
</script>

<svelte:head>
    <title>Riven</title>
    <link
        rel="preload"
        as="font"
        type="font/woff2"
        href={oxanium400Woff2}
        crossorigin="anonymous" />
</svelte:head>

<AppLockGuard enabled={data.appLock.enabled} timeoutMinutes={data.appLock.timeoutMinutes} />

<ModeWatcher defaultMode="dark" defaultTheme="darkmatter" />
<Toaster richColors closeButton />

<div
    class="bg-background relative grid h-dvh w-screen grid-cols-1 overflow-hidden md:grid-cols-[auto_1fr]">
    <Sidebar user={data.user} addons={data.addonNav ?? []} hidden={data.navHidden ?? []} />
    <main class="relative overflow-hidden">
        <div
            bind:this={mainContent}
            class="size-full overflow-x-hidden overflow-y-scroll"
            style="scrollbar-gutter: stable;">
            <Header />
            {@render children?.()}
        </div>
    </main>
    <MobileNav />
</div>

<!-- Rendered once: play buttons anywhere in the app open it via the store. -->
<OverlayPlayer />
<!--
    Below the player in the tree and it checks `player.current` itself:
    a modal over a film is the worst thing an app can do, and a pairing
    request waits three minutes, so it can wait for the film to be closed.
-->
<TvPairPrompt />
