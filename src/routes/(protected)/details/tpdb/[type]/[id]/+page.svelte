<script lang="ts">
    import ItemDelete from "$lib/components/media/riven/item-delete.svelte";
    import TrashIcon from "@lucide/svelte/icons/trash-2";
    import type { PageData, ActionData } from "./$types";
    import { streamed } from "$lib/streamed.svelte";
    import { enhance } from "$app/forms";
    import { resolve } from "$app/paths";
    import { Button } from "$lib/components/ui/button/index.js";
    import { Badge } from "$lib/components/ui/badge/index.js";
    import PageShell from "$lib/components/page-shell.svelte";
    import DownloadIcon from "@lucide/svelte/icons/download";
    import ItemManualScrape from "$lib/components/media/riven/item-manual-scrape.svelte";
    import BookmarkIcon from "@lucide/svelte/icons/bookmark";
    import CheckIcon from "@lucide/svelte/icons/check";
    import LoaderIcon from "@lucide/svelte/icons/loader-circle";
    import RotateCcwIcon from "@lucide/svelte/icons/rotate-ccw";
    import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
    import * as Collapsible from "$lib/components/ui/collapsible/index.js";
    import AddonSlot from "$lib/components/addon-slot.svelte";
    import AddToCollection from "$lib/components/media/riven/add-to-collection.svelte";
    import CandidateReleases from "$lib/components/media/riven/candidate-releases.svelte";
    import KeepOnDisk from "$lib/components/media/riven/keep-on-disk.svelte";
    import { describeState } from "$lib/utils/item-state";
    import { liveState } from "$lib/utils/live-state.svelte";
    import { formatBytes } from "$lib/helpers";
    import { cn } from "$lib/utils";
    import { SvelteMap, SvelteSet } from "svelte/reactivity";
    import { votes } from "$lib/title-extras";
    import TitlePlayback from "$lib/components/media/title-playback.svelte";
    import MediaRowItem from "$lib/components/media/media-row-item.svelte";

    let { data, form }: { data: PageData; form: ActionData } = $props();

    const item = $derived(data.item as Record<string, any>);
    /*
        Both stream in after the title has painted -- see the load. Until they
        land the badge simply is not shown, which is the correct thing to say
        about membership we do not know yet.
    */
    const collectedStream = streamed(() => data.collected);
    const libraryStateStream = streamed(() => data.libraryState);

    const collected = $derived(collectedStream.value === true || (form as any)?.collected === true);

    // `libraryState` is what Riven already knows; the form result covers the
    // moment just after requesting, before the page has been reloaded.
    const libraryState = $derived(libraryStateStream.value ?? null);
    const requested = $derived(!!libraryState || (form as any)?.requested === true);
    const status = $derived(libraryState ? describeState(libraryState.state) : null);

    // Same live refresh as the brochure page, for the same reason: the state
    // shown must be the state the pipeline is actually in, not the one it was
    // in when the page loaded.
    liveState(
        () => status,
        () => requested && !libraryState
    );

    const files = $derived(libraryState?.files ?? []);
    const releases = $derived(libraryState?.streams ?? []);

    // Playable means a file is actually mounted, not merely that the item
    // reached Completed -- the VFS entry is what the stream endpoint reads.
    const playable = $derived(files.some((file) => file.available_in_vfs));

    const poster = $derived(item.poster || item.posters?.large || item.image || null);
    const backdrop = $derived(item.background?.full || item.background?.large || null);
    // A picture the cache could not get (gone from TPDB, refused) shows initials.
    // Retried before giving up: the backend fetches a picture on first sight,
    // and a slow or restarting backend used to leave initials until reload.
    const brokenPhotos = new SvelteSet<string>();
    const photoTries = new SvelteMap<string, number>();
    function photoFailed(id: string) {
        const tries = photoTries.get(id) ?? 0;

        if (tries >= 3) {
            brokenPhotos.add(id);
            return;
        }

        setTimeout(() => photoTries.set(id, tries + 1), 1500 * (tries + 1));
    }
    const initials = (name: string) =>
        name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() ?? "")
            .join("");
    const tags = $derived((item.tags ?? []).filter((t: any) => t?.name));

    // One row of the cast until expanded: as many 96px cards (plus the 16px
    // gap) as the section's width holds. Before the width is measured (SSR,
    // first paint) six, which is a row on any screen this page lays out for.
    let castWidth = $state(0);
    let castExpanded = $state(false);
    const perRow = $derived(castWidth ? Math.max(1, Math.floor((castWidth + 16) / 112)) : 6);

    // Related rows link the same way list-item.svelte does: prefer the TPDB
    // uuid, falling back to the numeric id.
    const relatedHref = (related: Record<string, any>) =>
        `/details/tpdb/${data.type}/${related.tpdb_uuid ?? related.id}`;

    // TPDB reports duration in seconds.
    const runtime = $derived.by(() => {
        const seconds = Number(item.duration ?? 0);
        if (!seconds) return null;
        const h = Math.floor(seconds / 3600);
        const m = Math.round((seconds % 3600) / 60);
        return h ? `${h}h ${m}m` : `${m}m`;
    });
</script>

<svelte:head>
    <title>{item.title || "Title"} - Riven TPDB</title>
</svelte:head>

<PageShell class="bg-background relative flex min-h-screen flex-col overflow-x-hidden">
    <!--
        The banner. A real 16:9 image (TMDB backdrop, or a scene's still) is
        shown properly; TPDB's own `background` for a movie is the tall box
        cover, which only works as a faint wash, so it stays at 30%.
    -->
    {#if data.wide}
        <div class="pointer-events-none absolute inset-x-0 top-0 h-[70vh]">
            <img src={data.wide} alt="" class="h-full w-full object-cover object-top opacity-60" />
            <div class="from-background absolute inset-0 bg-gradient-to-t via-transparent"></div>
            <div
                class="from-background/90 absolute inset-0 bg-gradient-to-r via-transparent to-transparent">
            </div>
        </div>
    {:else if backdrop}
        <div class="pointer-events-none absolute inset-x-0 top-0 h-[60vh]">
            <img src={backdrop} alt="" class="h-full w-full object-cover opacity-30" />
            <div class="from-background absolute inset-0 bg-gradient-to-t via-transparent"></div>
        </div>
    {/if}

    <div
        class="relative z-10 mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-6 pt-10 pb-24 md:px-12 md:pt-20">
        <div class="flex flex-col gap-8 md:flex-row">
            {#if poster}
                <img
                    src={poster}
                    alt={item.title}
                    class="w-56 shrink-0 self-start rounded-2xl shadow-2xl shadow-black/50" />
            {/if}

            <div class="flex flex-col gap-4">
                <h1 class="text-foreground text-3xl font-black tracking-tight sm:text-5xl">
                    {item.title}
                </h1>

                <div class="text-muted-foreground flex flex-wrap items-center gap-3 text-sm">
                    {#if item.site?.name}
                        <!-- The storefront's studio page when one exists; otherwise the
                             directory, already searched for the name, which is what
                             finding it by hand used to mean. -->
                        <a
                            href={data.studio
                                ? resolve(`/studios/${data.studio.id}`)
                                : `${resolve("/studios")}?q=${encodeURIComponent(item.site.name)}`}
                            class="text-foreground font-semibold underline-offset-4 hover:underline"
                            title={data.studio ? `Open ${data.studio.name}` : "Find this studio"}>
                            {item.site.name}
                        </a>
                    {/if}
                    {#if item.date}<span>{item.date}</span>{/if}
                    {#if runtime}<span>{runtime}</span>{/if}
                    {#if data.imdb}
                        <a
                            href={`https://www.imdb.com/title/${data.imdb.id}/`}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="flex items-center gap-1.5 rounded-md bg-[#f5c518] px-1.5 py-0.5 text-xs font-bold text-black"
                            title="IMDb rating">
                            IMDb {data.imdb.rating.toFixed(1)}
                            <span class="font-normal text-black/70"
                                >({votes(data.imdb.votes)})</span>
                        </a>
                    {/if}
                </div>

                {#if libraryState?.riven_id}
                    <div class="flex flex-wrap items-center gap-2">
                        <TitlePlayback
                            show="summary"
                            itemId={libraryState.riven_id}
                            title={item.title}
                            {poster} />
                    </div>
                {/if}

                {#if item.description}
                    <p class="text-muted-foreground max-w-3xl leading-relaxed">
                        {item.description}
                    </p>
                {/if}

                {#if tags.length}
                    <div class="flex flex-wrap gap-1.5">
                        {#each tags.slice(0, 20) as tag (tag.id ?? tag.name)}
                            <Badge variant="outline" class="text-xs">{tag.name}</Badge>
                        {/each}
                    </div>
                {/if}

                <div class="mt-2 flex flex-wrap items-center gap-3">
                    {#if playable && libraryState}
                        <!-- Play, or Resume and Start over: the same rules as the player. -->
                        <TitlePlayback
                            show="actions"
                            itemId={libraryState.riven_id}
                            title={item.title}
                            {poster} />
                    {/if}

                    <!-- Only once the file exists: there is nothing to copy
                         from a title Riven has not downloaded yet. -->
                    {#if playable && libraryState}
                        <KeepOnDisk id={libraryState.riven_id} title={item.title} />
                    {/if}

                    <!--
                        A title already in the library must not offer Request
                        as though nothing had happened -- show where it actually
                        stands instead, and only fall back to the form when
                        Riven has never seen it.
                    -->
                    {#if status}
                        <Button variant="outline" disabled>
                            {#if status.available}
                                <CheckIcon class="mr-2 size-4" />
                            {:else if status.inProgress}
                                <LoaderIcon class="mr-2 size-4 animate-spin" />
                            {:else}
                                <DownloadIcon class="mr-2 size-4" />
                            {/if}
                            {status.label}
                        </Button>
                    {:else}
                        <form method="POST" action="?/request" use:enhance>
                            <input type="hidden" name="uuid" value={item.id} />
                            <input type="hidden" name="type" value={data.type} />
                            <Button type="submit" disabled={requested}>
                                <DownloadIcon class="mr-2 size-4" />
                                {requested ? "Queued in Riven" : "Request"}
                            </Button>
                        </form>
                    {/if}

                    {#if libraryState?.riven_id}
                        <ItemDelete
                            title={item.title}
                            ids={[libraryState.riven_id]}
                            variant="outline"
                            size="default"
                            class="text-red-400 hover:bg-red-500/15 hover:text-red-300">
                            <TrashIcon class="mr-2 size-4" />
                            Delete
                        </ItemDelete>
                    {/if}

                    <!--
                        Manual scrape: pick the exact release and file rather
                        than letting the ranker choose. Addressed by TPDB uuid,
                        so it works before the title exists in the library.
                    -->
                    <ItemManualScrape
                        title={item.title}
                        externalId=""
                        tpdbId={data.tpdbUuid}
                        mediaType="movie"
                        variant="outline"
                        size="default" />

                    <!--
                        One button. Local collections are named lists in
                        Riven; TPDB has exactly one flat, unnamed collection
                        per account -- so adding here also marks the title
                        collected on TPDB automatically (sync_to_tpdb, on by
                        default), rather than needing a second explicit
                        button for the same "I'm interested in this" action.
                    -->
                    <AddToCollection
                        tpdbId={data.tpdbUuid}
                        tpdbKind={data.type === "tv" ? "scene" : "movie"} />

                    {#if collected}
                        <span
                            class="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                            <BookmarkIcon class="size-3.5" /> Synced to TPDB
                        </span>
                    {/if}
                </div>

                {#if status}
                    <p class="text-muted-foreground text-xs">
                        {status.description}
                    </p>
                {/if}

                <!--
                    A multi-file release lists EVERY file it holds, with its
                    length and size. "On disk" below is what the VFS mounted,
                    which is only the first file of such a release.
                -->
                {#if playable && libraryState?.riven_id}
                    <div class="mt-2">
                        <TitlePlayback
                            show="files"
                            itemId={libraryState.riven_id}
                            title={item.title}
                            {poster} />
                    </div>
                {/if}

                {#if files.length}
                    <div class="mt-2 flex flex-col gap-2">
                        <p
                            class="text-primary font-mono text-xs font-semibold tracking-wider uppercase">
                            On disk
                        </p>
                        {#each files as file (file.path ?? file.filename)}
                            <div class="bg-muted/40 flex flex-col gap-1.5 rounded-lg p-3">
                                <div class="flex flex-wrap items-center gap-2">
                                    {#if file.resolution}
                                        <Badge variant="secondary" class="font-mono text-xs">
                                            {file.resolution}
                                        </Badge>
                                    {/if}
                                    {#if file.codec}
                                        <Badge variant="outline" class="font-mono text-xs">
                                            {file.codec}
                                        </Badge>
                                    {/if}
                                    {#if file.hdr_type}
                                        <Badge variant="outline" class="font-mono text-xs">
                                            {file.hdr_type}
                                        </Badge>
                                    {/if}
                                    <Badge variant="outline" class="font-mono text-xs">
                                        {formatBytes(file.file_size)}
                                    </Badge>
                                    {#if !file.available_in_vfs}
                                        <Badge variant="outline" class="text-xs">Not mounted</Badge>
                                    {/if}
                                </div>
                                {#if file.path}
                                    <p class="text-muted-foreground font-mono text-xs break-all">
                                        {file.path}
                                    </p>
                                {/if}
                                <p class="text-muted-foreground/70 font-mono text-xs break-all">
                                    from {file.filename}
                                </p>
                            </div>
                        {/each}
                    </div>
                {/if}
                <!--
                    Candidate releases: every release the scrapers found for
                    this title. Shared with the riven-id detail page so the two
                    cannot drift -- see candidate-releases.svelte.
                -->
                <CandidateReleases {releases} rivenId={libraryState?.riven_id} />

                <!--
                    Watch from a site: play a direct link without downloading
                    or adding to the library. This section appears below
                    candidate releases because the releases are what you'd use
                    to add something new; watching direct is for when you just
                    want to stream now.
                -->
                <AddonSlot
                    name="details"
                    props={{ title: item.title, itemId: libraryState?.riven_id ?? null }} />

                {#if collected}
                    <p class="text-muted-foreground text-xs">
                        TPDB has no endpoint for removing a title from a collection, so this cannot
                        be undone from here.
                    </p>
                {/if}

                {#if (form as any)?.message}
                    <p class="text-destructive text-sm">{(form as any).message}</p>
                {/if}
            </div>
        </div>

        <!--
            The cast, most important first (see `$lib/cast-order`). One row
            until expanded: a twenty-strong cast used to push everything else
            off the screen. The row is however many cards fit the width, not
            a fixed count, so it is exactly one row on a phone and on a wide
            monitor alike.
        -->
        {#if data.cast.length}
            <section class="flex flex-col gap-4" bind:clientWidth={castWidth}>
                <div class="flex items-baseline justify-between gap-4">
                    <h2 class="text-foreground text-2xl font-bold tracking-tight">Cast</h2>
                    {#if data.cast.length > perRow}
                        <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground font-mono text-xs transition-colors"
                            aria-expanded={castExpanded}
                            onclick={() => (castExpanded = !castExpanded)}>
                            {castExpanded ? "Show less" : `Show all ${data.cast.length}`}
                        </button>
                    {/if}
                </div>
                <ul class="flex flex-wrap gap-4">
                    {#each castExpanded ? data.cast : data.cast.slice(0, perRow) as performer (performer.id)}
                        <li>
                            <!-- The library's cast facet is the only page a performer has. -->
                            <a
                                href={`${resolve("/library")}?performer=${encodeURIComponent(performer.name)}`}
                                class="group flex w-24 flex-col items-center gap-1.5 text-center">
                                <span
                                    class="bg-muted text-muted-foreground ring-border group-hover:ring-primary flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-lg text-lg font-semibold ring-1 transition">
                                    {#if performer.photo && !brokenPhotos.has(performer.id)}
                                        <img
                                            src={(photoTries.get(performer.id) ?? 0)
                                                ? `${performer.photo}&r=${photoTries.get(performer.id)}`
                                                : performer.photo}
                                            alt=""
                                            width="96"
                                            height="144"
                                            loading="lazy"
                                            decoding="async"
                                            class="size-full object-cover"
                                            onerror={() => photoFailed(performer.id)} />
                                    {:else}
                                        {initials(performer.name)}
                                    {/if}
                                </span>
                                <span class="text-foreground line-clamp-2 text-xs leading-tight">
                                    {performer.name}
                                </span>
                            </a>
                        </li>
                    {/each}
                </ul>
            </section>
        {/if}

        {#await data.streamed.similar then similar}
            {#if similar.length}
                <div class="flex flex-col gap-4">
                    <h2 class="text-foreground text-2xl font-bold tracking-tight">
                        Related on TPDB
                    </h2>
                    <div class="divide-border/60 flex flex-col divide-y">
                        {#each similar as related (related.id)}
                            <MediaRowItem item={related} href={relatedHref(related)} />
                        {/each}
                    </div>
                </div>
            {/if}
        {/await}
    </div>
</PageShell>
