<script lang="ts">
    /**
     * What this device has downloaded. Read from the app on the phone, so the
     * list differs between devices and a plain browser has none. With no
     * connection this page cannot load; the app shows the same files itself.
     */
    import { onMount } from "svelte";
    import PageShell from "$lib/components/page-shell.svelte";
    import { Button } from "$lib/components/ui/button/index.js";
    import PlayIcon from "@lucide/svelte/icons/play";
    import PauseIcon from "@lucide/svelte/icons/pause";
    import TrashIcon from "@lucide/svelte/icons/trash-2";
    import RotateIcon from "@lucide/svelte/icons/rotate-cw";
    import { deviceDownloads, percent } from "$lib/stores/device-downloads.svelte";
    import { muxNative, openDownloads, type DeviceDownload } from "$lib/native-shell";
    import { formatBytes } from "$lib/helpers";

    let ready = $state(false);
    let confirming = $state<string | null>(null);

    onMount(() => {
        deviceDownloads.refresh();
        ready = true;
    });

    const sections = [
        { id: "library", label: "Library" },
        { id: "web", label: "Web links" },
        { id: "onlyfans", label: "OnlyFans" }
    ];

    const grouped = $derived(
        sections
            .map((section) => ({
                ...section,
                items: deviceDownloads.items.filter((d) => (d.section || "library") === section.id)
            }))
            .filter((section) => section.items.length)
    );

    function describe(d: DeviceDownload): string {
        const size = d.total > 0 ? formatBytes(d.total) : "";
        switch (d.state) {
            case "done":
                return [d.files > 1 ? `${d.files} files` : "", size].filter(Boolean).join(" · ");
            case "downloading":
                return `${formatBytes(d.done)} of ${size || "?"} · ${percent(d)}%`;
            case "preparing":
                return "The server is preparing the file";
            case "queued":
                return d.done > 0 ? `Waiting · ${percent(d)}%` : "Waiting to start";
            case "paused":
                return `Paused · ${percent(d)}%`;
            case "needs_login":
                return "Sign in again to continue";
            default:
                return d.error || "Failed";
        }
    }

    function act(action: (id: string) => unknown, id: string) {
        action(id);
        confirming = null;
        setTimeout(() => deviceDownloads.refresh(), 300);
    }

    // The saved address may carry this app's mount prefix; the router does not want it.
    const pageOf = (d: DeviceDownload) => d.page?.replace(/^\/app\/[\w-]+/, "") || null;
</script>

<svelte:head><title>Downloads</title></svelte:head>

<PageShell class="bg-background min-h-screen">
    <div class="mx-auto w-full max-w-3xl px-4 pt-24 pb-28 md:pt-10">
        <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h1 class="text-2xl font-semibold">Downloads</h1>
                <p class="text-muted-foreground text-sm">On this device only.</p>
            </div>
            {#if deviceDownloads.available}
                <Button variant="outline" onclick={() => openDownloads()}>Offline view</Button>
            {/if}
        </div>

        {#if ready && !deviceDownloads.available}
            <p class="text-muted-foreground">
                Downloads are saved by the Aasmaan Media Android app (version 0.2.0 or later). Open
                this page in that app to see what is on your phone.
            </p>
        {:else if ready && deviceDownloads.items.length === 0}
            <p class="text-muted-foreground">
                Nothing downloaded on this device yet. Use Download on any library title.
            </p>
        {/if}

        {#each grouped as section (section.id)}
            <h2 class="text-muted-foreground mt-6 mb-2 text-xs font-bold tracking-widest uppercase">
                {section.label}
            </h2>
            <ul class="flex flex-col gap-3">
                {#each section.items as d (d.id)}
                    <li class="border-border/60 bg-card flex gap-3 rounded-xl border p-3">
                        <div class="bg-muted h-24 w-16 shrink-0 overflow-hidden rounded-md">
                            {#if d.poster}
                                <img src={d.poster} alt="" class="h-full w-full object-cover" />
                            {/if}
                        </div>
                        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                            {#if pageOf(d)}
                                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                                <a href={pageOf(d)} class="truncate font-semibold">{d.title}</a>
                            {:else}
                                <span class="truncate font-semibold">{d.title}</span>
                            {/if}
                            <span class="text-muted-foreground text-xs">
                                {d.group && d.section !== "library" ? `${d.group} · ` : ""}{describe(d)}
                            </span>
                            {#if d.state !== "done"}
                                <div class="bg-muted h-1.5 overflow-hidden rounded-full">
                                    <div class="bg-primary h-full" style:width={`${percent(d)}%`}></div>
                                </div>
                            {/if}
                            <div class="mt-1 flex flex-wrap gap-2">
                                {#if d.playable}
                                    <Button size="sm" onclick={() => muxNative()?.playDownload?.(d.id)}>
                                        <PlayIcon class="mr-1 size-4" />
                                        {d.state === "done" ? "Play" : "Play now"}
                                    </Button>
                                {/if}
                                {#if ["downloading", "queued", "preparing"].includes(d.state)}
                                    <Button size="sm" variant="outline" onclick={() => act((id) => muxNative()?.pause(id), d.id)}>
                                        <PauseIcon class="mr-1 size-4" /> Pause
                                    </Button>
                                {:else if d.state !== "done"}
                                    <Button size="sm" variant="outline" onclick={() => act((id) => muxNative()?.resume(id), d.id)}>
                                        <RotateIcon class="mr-1 size-4" /> Resume
                                    </Button>
                                {/if}
                                {#if confirming === d.id}
                                    <Button size="sm" variant="destructive" onclick={() => act((id) => muxNative()?.cancel(id), d.id)}>
                                        Delete from this device
                                    </Button>
                                    <Button size="sm" variant="ghost" onclick={() => (confirming = null)}>Keep</Button>
                                {:else}
                                    <Button size="sm" variant="ghost" aria-label="Delete" onclick={() => (confirming = d.id)}>
                                        <TrashIcon class="size-4" />
                                    </Button>
                                {/if}
                            </div>
                        </div>
                    </li>
                {/each}
            </ul>
        {/each}
    </div>
</PageShell>
