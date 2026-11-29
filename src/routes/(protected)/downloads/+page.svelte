<script lang="ts">
    /**
     * The sidebar's Downloads entry. The list itself is the Android app's own
     * screen: it knows each download's route and speed, and it works with no
     * connection, which this page cannot. So this only opens it.
     */
    import { onMount } from "svelte";
    import PageShell from "$lib/components/page-shell.svelte";
    import { Button } from "$lib/components/ui/button/index.js";
    import { muxNative, openDownloads } from "$lib/native-shell";

    let inApp = $state(true);

    onMount(() => {
        inApp = !!muxNative();
        openDownloads();
    });
</script>

<svelte:head><title>Downloads</title></svelte:head>

<PageShell class="bg-background min-h-screen">
    <div class="mx-auto w-full max-w-xl px-4 pt-24 md:pt-10">
        <h1 class="mb-2 text-2xl font-semibold">Downloads</h1>
        {#if inApp}
            <p class="text-muted-foreground mb-4">
                Downloads are kept on this device and shown by the app, also without a connection:
                long-press the app icon and choose Downloads.
            </p>
            <Button onclick={() => openDownloads()}>Open downloads</Button>
        {:else}
            <p class="text-muted-foreground">Downloads are saved by the Aasmaan Media Android app.</p>
        {/if}
    </div>
</PageShell>
