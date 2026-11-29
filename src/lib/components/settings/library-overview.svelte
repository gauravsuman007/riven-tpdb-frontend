<script lang="ts">
    /**
     * The library by what can actually be played. Each figure opens the list of
     * titles behind it.
     */
    import { onMount } from "svelte";
    import * as Card from "$lib/components/ui/card/index.js";
    import * as Dialog from "$lib/components/ui/dialog/index.js";
    import { describeState } from "$lib/utils/item-state";

    type Title = { id: number; title: string; state: string; type: string };
    type Group = "library" | "available" | "not_downloaded" | "needs_redownload" | "queued";

    const groups: { id: Group; label: string; hint: string; tone: string }[] = [
        { id: "library", label: "In library", hint: "Every title", tone: "text-foreground" },
        { id: "available", label: "Available", hint: "Ready to play", tone: "text-green-500" },
        { id: "not_downloaded", label: "Not yet downloaded", hint: "Never fetched yet", tone: "text-sky-400" },
        { id: "needs_redownload", label: "Need redownload", hint: "Deleted by the debrid provider", tone: "text-orange-400" },
        { id: "queued", label: "Queued", hint: "Downloading or redownloading", tone: "text-violet-400" }
    ];

    let data = $state<Record<Group, Title[]> | null>(null);
    let failed = $state(false);
    let open = $state<Group | null>(null);
    let filter = $state("");

    async function load() {
        try {
            const response = await fetch("/api/library-overview");
            if (!response.ok) throw new Error(String(response.status));
            data = await response.json();
            failed = false;
        } catch {
            failed = true;
        }
    }

    onMount(() => {
        void load();
    });

    function show(group: Group) {
        filter = "";
        open = group;
        // Figures move while downloads finish: ask again as the list opens.
        void load();
    }

    const shown = $derived(
        open && data ? data[open].filter((t) => t.title.toLowerCase().includes(filter.trim().toLowerCase())) : []
    );
</script>

<section class="mb-8">
    <h2 class="text-muted-foreground mb-3 text-sm font-medium">Library overview</h2>
    {#if failed && !data}
        <p class="text-muted-foreground text-sm">The overview could not be loaded.</p>
    {:else}
        <div class="grid grid-cols-2 gap-3 md:grid-cols-5">
            {#each groups as group (group.id)}
                <button type="button" class="text-left" disabled={!data} onclick={() => show(group.id)}>
                    <Card.Root class="hover:border-primary/50 h-full transition-colors">
                        <Card.Content class="p-4">
                            <div class="text-2xl font-bold tabular-nums {group.tone}">
                                {data ? data[group.id].length : "…"}
                            </div>
                            <div class="text-sm font-medium">{group.label}</div>
                            <div class="text-muted-foreground text-xs">{group.hint}</div>
                        </Card.Content>
                    </Card.Root>
                </button>
            {/each}
        </div>
    {/if}
</section>

<Dialog.Root open={open !== null} onOpenChange={(value) => !value && (open = null)}>
    <Dialog.Content class="flex max-h-[80vh] flex-col gap-3 sm:max-w-xl">
        <Dialog.Header>
            <Dialog.Title>
                {groups.find((g) => g.id === open)?.label} · {open && data ? data[open].length : 0}
            </Dialog.Title>
        </Dialog.Header>
        <input
            bind:value={filter}
            placeholder="Filter titles"
            aria-label="Filter titles"
            class="border-border bg-background w-full rounded-md border px-3 py-2 text-sm" />
        <ul class="min-h-0 flex-1 overflow-y-auto">
            {#each shown as title (title.id)}
                <li>
                    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                    <a
                        href={`/details/riven/${title.id}`}
                        onclick={() => (open = null)}
                        class="hover:bg-accent/50 flex items-center justify-between gap-3 rounded-md px-2 py-2 text-sm">
                        <span class="min-w-0 truncate">{title.title}</span>
                        <span class="text-muted-foreground shrink-0 text-xs">{describeState(title.state).label}</span>
                    </a>
                </li>
            {:else}
                <li class="text-muted-foreground px-2 py-4 text-sm">No titles here.</li>
            {/each}
        </ul>
    </Dialog.Content>
</Dialog.Root>
