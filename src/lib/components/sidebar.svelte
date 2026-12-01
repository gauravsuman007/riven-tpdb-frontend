<script lang="ts">
    import { goto } from "$app/navigation";
    import { page } from "$app/state";
    import { authClient } from "$lib/auth-client";
    import NotificationCenter from "$lib/components/notification-center.svelte";
    import * as Avatar from "$lib/components/ui/avatar/index.js";
    import { Button } from "$lib/components/ui/button/index.js";
    import { getInitials } from "$lib/utils";
    import { resolve } from "$app/paths";
    import DownloadIcon from "@lucide/svelte/icons/download";
    import { deviceDownloads } from "$lib/stores/device-downloads.svelte";
    import { shellHasBar } from "$lib/native-shell";
    import FileClock from "@lucide/svelte/icons/file-clock";
    import Home from "@lucide/svelte/icons/home";
    import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
    import LogOut from "@lucide/svelte/icons/log-out";
    import Mountain from "@lucide/svelte/icons/mountain";
    import Settings from "@lucide/svelte/icons/settings";
    import Search from "@lucide/svelte/icons/search";
    import Library from "@lucide/svelte/icons/library";
    import Compass from "@lucide/svelte/icons/compass";
    import User from "@lucide/svelte/icons/user";
    import Users from "@lucide/svelte/icons/users";
    import Puzzle from "@lucide/svelte/icons/puzzle";
    import Film from "@lucide/svelte/icons/film";
    import Image from "@lucide/svelte/icons/image";
    import Music from "@lucide/svelte/icons/music";
    import Star from "@lucide/svelte/icons/star";
    import type { AddonNav } from "$lib/addons";
    import { getContext } from "svelte";
    import { NAV_ITEMS } from "$lib/tv/manifest";
    import Tooltip from "./tooltip.svelte";
    import ThemeSwitcher from "./theme-switcher.svelte";
    import ShellExit from "$lib/components/shell-exit.svelte";
    import { fly } from "svelte/transition";
    import { cubicOut } from "svelte/easing";
    import type { createSidebarStore } from "$lib/stores/global.svelte";

    /*
        The entries come from `$lib/tv/manifest`, which `riven-tv` also reads
        over `/api/tv/shell` -- the television cannot run this bundle and
        draws its own nav. Only the icons stay here: they are components,
        not data, and nothing on the other side could render one.

        Order, labels and destinations are the manifest's. Add an entry
        there and give it an icon below.
    */
    const icons: Record<string, typeof Home> = {
        home: Home,
        dashboard: LayoutDashboard,
        library: Library,
        explore: Compass,
        search: Search,
        profile: User,
        settings: Settings,
        logs: FileClock,
        // Below this line the keys are lucide icon names rather than host nav
        // keys: an add-on names its icon, and these are the ones it can have.
        // Anything else falls back to the puzzle piece.
        users: Users,
        puzzle: Puzzle,
        film: Film,
        image: Image,
        music: Music,
        star: Star
    };

    // `user` stays untyped, as it was: the layout hands over the session
    // object and annotating it here would only restate that shape badly.
    let {
        user,
        addons = [],
        hidden = []
    }: { user: any; addons?: AddonNav[]; hidden?: string[] } = $props();

    /*
        The entries this viewer has turned off, by key -- a manifest key for a
        host entry, an href for an add-on's. Chosen on the General settings
        tab and stored per user; see `$lib/nav.ts`. Home and Settings are not
        removable and the server refuses to store them as hidden, so no guard
        is needed here.
    */
    const hiddenKeys = $derived(new Set(hidden));

    /*
        Host entries first, then one per installed add-on. An add-on's entry
        is DATA -- label, icon name and href, read from /api/v1/addons -- so
        installing one puts it in the sidebar without this file changing.
        Only the icon needs resolving here, because an icon is a component and
        nothing on the API side could send one; an unrecognised name falls
        back rather than leaving a hole where the add-on should be.
    */
    const navItems = $derived([
        ...NAV_ITEMS.filter((item) => !hiddenKeys.has(item.key)).map((item) => ({
            href: item.href,
            icon: icons[item.key] ?? Mountain,
            label: item.label
        })),
        ...addons
            .filter((addon) => !hiddenKeys.has(addon.href))
            .map((addon) => ({
                // Cast: an add-on's href is `/x/<key>` and is only known at
                // runtime, so it cannot be a member of SvelteKit's generated
                // union of literal routes. The route itself is real -- it is
                // `/x/[addon]/[...rest]` -- and `resolve` passes an unknown path
                // through unchanged.
                href: addon.href as (typeof NAV_ITEMS)[number]["href"],
                icon: icons[addon.icon] ?? Puzzle,
                label: addon.label
            })),
        // Only where there is something to list: inside the Android app. Not in
        // the shared manifest, which the television reads.
        ...(deviceDownloads.available && !shellHasBar()
            ? [
                  {
                      href: "/downloads" as (typeof NAV_ITEMS)[number]["href"],
                      icon: DownloadIcon,
                      label: "Downloads"
                  }
              ]
            : [])
    ]);

    /*
        Prefix, not equality. Explore is a hub with children (/explore/awards,
        /explore/brochure), and an exact match would leave the whole nav with
        nothing highlighted the moment someone opened a tab -- which reads as
        having navigated out of the section they are plainly still in. "/" is
        excluded because every path starts with it.
    */
    function isActive(href: (typeof navItems)[number]["href"]): boolean {
        const target = resolve(href);

        if (target === "/") {
            return page.url.pathname === "/";
        }

        return page.url.pathname === target || page.url.pathname.startsWith(`${target}/`);
    }

    const SidebarStore = getContext<ReturnType<typeof createSidebarStore>>("sidebarStore");
</script>

<aside
    class="bg-background/40 top-0 left-0 z-50 hidden h-screen w-14 flex-col items-center border-r border-white/5 backdrop-blur-md md:flex">
    <div class="flex h-18 w-full items-center justify-center">
        <div class="text-primary flex items-center justify-center">
            <Mountain class="size-5" />
        </div>
    </div>
    <nav class="mt-4 flex flex-col items-center gap-3.5" aria-label="Main Navigation">
        <!--
            For a client pointed straight at this app -- the multiplexer
            injects its own way back. See shell-exit.svelte. Renders
            nothing in an ordinary browser.
        -->
        <ShellExit />
        {#each navItems as item (item.href)}
            <Tooltip>
                {#snippet trigger()}
                    <a
                        data-sveltekit-preload-data={item.label === "Settings" ? "off" : "hover"}
                        href={resolve(item.href)}
                        class="hover:bg-accent/80 group relative flex h-10 w-10 items-center justify-center rounded-md transition-colors"
                        class:bg-accent={isActive(item.href)}
                        aria-label={item.label}
                        aria-current={isActive(item.href) ? "page" : undefined}>
                        <item.icon class="size-5" />
                    </a>
                {/snippet}
                {#snippet content()}
                    <p>
                        {item.label}
                    </p>
                {/snippet}
            </Tooltip>
        {/each}
    </nav>

    <div class="mt-auto flex flex-col items-center gap-3.5 pb-4">
        <NotificationCenter
            variant="ghost"
            side="right"
            align="end"
            class="hover:bg-accent/80 group rounded-md transition-colors" />
        <ThemeSwitcher />
        {#if user}
            <Tooltip>
                {#snippet trigger()}
                    <!-- The profile is a settings tab now; /auth only
                         redirects here, so link straight at the tab. -->
                    <a
                        href="{resolve('/settings')}?tab=profile"
                        class="cursor-pointer"
                        aria-label="Profile">
                        <Avatar.Root>
                            {#if user.image}
                                <Avatar.Image src={user.image} alt={user.name} />
                            {/if}
                            <Avatar.Fallback class="bg-primary text-primary-foreground">
                                {getInitials(user.name)}
                            </Avatar.Fallback>
                        </Avatar.Root>
                    </a>
                {/snippet}
                {#snippet content()}
                    <p class="font-medium">
                        {user.name}
                    </p>
                {/snippet}
            </Tooltip>

            <Button
                onclick={async () => {
                    await authClient.signOut({
                        fetchOptions: {
                            onSuccess: () => {
                                goto(resolve("/auth/login"));
                            }
                        }
                    });
                }}
                variant="ghost"
                size="icon"
                class="size-10 cursor-pointer rounded-md"
                aria-label="Logout">
                <LogOut class="size-5" />
            </Button>
        {:else}
            <a href={resolve("/auth/login")} class="cursor-pointer" aria-label="Login">
                <Avatar.Root>
                    <Avatar.Fallback class="bg-primary text-primary-foreground">
                        {getInitials("Guest")}
                    </Avatar.Fallback>
                </Avatar.Root>
            </a>
        {/if}
    </div>
</aside>

{#if SidebarStore.isOpen}
    <!-- Backdrop -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        onclick={() => SidebarStore.toggle()}
        role="button"
        tabindex="0"
        onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
                SidebarStore.toggle();
            }
        }}
        class="fixed inset-0 z-40 cursor-default md:hidden">
    </div>

    <!-- Pop-out Menu -->
    <div
        transition:fly={{ y: 10, duration: 200, easing: cubicOut }}
        class="fixed right-4 bottom-24 z-50 flex w-72 origin-bottom-right flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/80 shadow-2xl shadow-black/50 backdrop-blur-xl md:hidden">
        <div class="p-3">
            {#if user}
                <div class="mb-4 flex items-center justify-between px-2">
                    <a
                        href="{resolve('/settings')}?tab=profile"
                        class="flex items-center gap-3"
                        onclick={() => SidebarStore.toggle()}>
                        <Avatar.Root class="size-8">
                            {#if user.image}
                                <Avatar.Image src={user.image} alt={user.name} />
                            {/if}
                            <Avatar.Fallback class="bg-primary text-primary-foreground text-xs">
                                {getInitials(user.name)}
                            </Avatar.Fallback>
                        </Avatar.Root>
                        <p class="text-foreground/90 text-sm font-medium">
                            {user.username}
                        </p>
                    </a>

                    <div class="flex items-center gap-1">
                        <ThemeSwitcher />
                        <Button
                            onclick={async () => {
                                await authClient.signOut({
                                    fetchOptions: {
                                        onSuccess: () => {
                                            goto(resolve("/auth/login"));
                                        }
                                    }
                                });
                            }}
                            variant="ghost"
                            size="icon"
                            class="text-muted-foreground hover:text-foreground size-8 rounded-full hover:bg-white/10"
                            aria-label="Logout">
                            <LogOut class="size-4" />
                        </Button>
                    </div>
                </div>
            {:else}
                <div class="mb-4 flex items-center gap-3 px-2">
                    <Avatar.Root class="size-8">
                        <Avatar.Fallback class="bg-primary text-primary-foreground">
                            {getInitials("Guest")}
                        </Avatar.Fallback>
                    </Avatar.Root>
                    <p class="text-sm font-medium">Guest</p>
                </div>
            {/if}

            <nav class="flex flex-col gap-1" aria-label="Mobile Navigation">
                {#each navItems as item (item.href)}
                    <a
                        href={resolve(item.href)}
                        onclick={() => SidebarStore.toggle()}
                        class="hover:text-foreground flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors hover:bg-white/10
						{isActive(item.href) ? 'text-primary bg-white/10' : 'text-muted-foreground'}"
                        aria-current={isActive(item.href) ? "page" : undefined}>
                        <item.icon class="size-4" />
                        <span>{item.label}</span>
                    </a>
                {/each}
            </nav>
        </div>
    </div>
{/if}
