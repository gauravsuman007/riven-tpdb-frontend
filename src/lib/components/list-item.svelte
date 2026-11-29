<script lang="ts">
    import PortraitCard from "$lib/components/media/portrait-card.svelte";
    import { Badge } from "$lib/components/ui/badge/index.js";
    import { cn } from "$lib/utils";
    import { describeState } from "$lib/utils/item-state";
    import { deviceDownloads } from "$lib/stores/device-downloads.svelte";
    import { openPlayer } from "$lib/stores/player.svelte";
    import { imdbRating } from "$lib/stores/imdb.svelte";

    const badgeVariantClasses: Record<string, string> = {
        success: "bg-green-600/90 text-white border-0",
        error: "bg-red-600/90 text-white border-0",
        default: "bg-yellow-600/90 text-white border-0"
    };

    let {
        data = $bindable(),
        indexer = $bindable<string | undefined>(),
        type = $bindable<string | undefined>(),
        isSelectable = false,
        selectStore = undefined,
        selecting = false,
        class: className = ""
    } = $props();

    // Normalize type for different indexers
    let normalizedType = $derived.by(() => {
        let t = type;
        if (indexer === "anilist" && !t) t = data.media_type;
        if ((indexer === "tvdb" || indexer === "tmdb") && t === "show") t = "tv";
        // Ensure type is set if only in data
        if (!t && data.media_type) t = data.media_type;
        return t;
    });

    let mediaURL = $derived.by(() => {
        if (!data.id) return null;

        // A library row with no external id at all -- rendered from the item
        // itself. Routed explicitly rather than through the generic fallback
        // at the bottom, which would build "/details/riven/movie/{id}" and
        // 404: this page takes only an id.
        if (indexer === "riven") {
            return `/details/riven/${data.id}`;
        }

        // TPDB items are addressed by their UUID and have their own detail
        // page; the TMDB one expects seasons/episodes and external ids.
        if (indexer === "tpdb") {
            if (normalizedType === "person" || normalizedType === "company") return null;
            const uuid = data.tpdb_uuid ?? data.id;
            return `/details/tpdb/${normalizedType === "tv" ? "tv" : "movie"}/${uuid}`;
        }

        if (normalizedType === "person" || normalizedType === "company") {
            return `/details/entity/${data.id}/${normalizedType}`;
        }

        if (
            (indexer === "tmdb" || indexer === "tvdb" || indexer === undefined) &&
            (normalizedType === "movie" || normalizedType === "tv")
        ) {
            // Include indexer as query param when it's tvdb so details page knows to skip resolution
            const queryParam = indexer === "tvdb" ? "?indexer=tvdb" : "";
            // If indexer is undefined, assume tmdb behavior for now as default
            return `/details/media/${data.id}/${normalizedType}${queryParam}`;
        }
        return `/details/${indexer}${normalizedType ? `/${normalizedType}` : ""}/${data.id}`;
    });

    let subtitle = $derived.by(() => {
        const parts = [];
        if (data.media_type === "tv" || normalizedType === "tv") parts.push("TV");
        else if (data.media_type === "movie" || normalizedType === "movie") parts.push("Movie");
        else if (data.media_type === "person" || normalizedType === "person") parts.push("Person");
        else if (data.media_type === "company" || normalizedType === "company")
            parts.push("Studio");

        if (data.year && data.year !== "N/A") parts.push(data.year);
        return parts.join(" • ") || null;
    });

    // A card can offer playback only once the file exists and Riven knows
    // the item -- the stream endpoints are keyed on the Riven id, not TPDB's.
    // A copy on this device plays whatever state the server's copy is in.
    let canPlay = $derived(
        !!data.riven_id &&
            (describeState(data.state).available || !!deviceDownloads.library(data.riven_id)?.playable)
    );
    let stateColor = $derived(data.state ? describeState(data.state).barColor : null);

    // Only TPDB titles have one; the uuid shape keeps TMDB's numeric ids out.
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let imdb = $derived.by(() => {
        const uuid = data.tpdb_uuid ?? (indexer === "tpdb" ? data.id : null);
        return typeof uuid === "string" && UUID.test(uuid) ? imdbRating(uuid) : null;
    });

    // Default container classes (w-full allows grid to control width)
    // Merged with passed className
    const containerClasses = $derived(
        cn(
            "group relative block w-full outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-primary rounded-xl",
            className
        )
    );
</script>

{#snippet cardContent()}
    <PortraitCard
        title={data.title}
        {subtitle}
        image={data.poster_path}
        rating={data.rating}
        {imdb}
        {isSelectable}
        {selecting}
        isSelected={isSelectable && !!data.riven_id && selectStore?.has(data.riven_id!)}
        onSelectToggle={() => data.riven_id && selectStore?.toggle(data.riven_id!)}
        onPlay={canPlay && !selecting ? () => openPlayer(data.riven_id, data.title, data.poster_path) : undefined}
        {stateColor}>
        {#snippet topRight()}
            {#if data.badge}
                <Badge
                    class={cn(
                        "border-white/10 px-2 py-0.5 text-[10px] shadow-sm backdrop-blur-md",
                        badgeVariantClasses[data.badge.variant] || badgeVariantClasses.default
                    )}>{data.badge.text}</Badge>
            {/if}
        {/snippet}
    </PortraitCard>
{/snippet}

{#if selecting && data.riven_id}
    <!-- Selecting: the whole poster ticks, and nothing navigates. -->
    <button
        type="button"
        class={cn(containerClasses, "text-left")}
        aria-pressed={!!selectStore?.has(data.riven_id)}
        onclick={() => selectStore?.toggle(data.riven_id)}>
        <div class="pointer-events-none">{@render cardContent()}</div>
    </button>
{:else if mediaURL}
    <!-- svelte-ignore svelte/no-navigation-without-resolve -->
    <a href={mediaURL} class={containerClasses}>
        {@render cardContent()}
    </a>
{:else}
    <div role="button" aria-disabled="true" tabindex="-1" class={containerClasses}>
        {@render cardContent()}
    </div>
{/if}
