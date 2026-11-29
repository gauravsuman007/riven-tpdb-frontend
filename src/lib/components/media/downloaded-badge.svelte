<script lang="ts">
    /**
     * "On this device", over a poster. Read from the phone through the app, so
     * it draws nothing in a browser. The parent must be positioned.
     */
    import CheckIcon from "@lucide/svelte/icons/arrow-down-to-line";
    import { deviceDownloads, percent } from "$lib/stores/device-downloads.svelte";

    let { itemId }: { itemId: number | null | undefined } = $props();

    const download = $derived(deviceDownloads.library(itemId));
</script>

{#if download}
    <span
        class="pointer-events-none absolute bottom-2 left-2 z-20 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white shadow {download.state ===
        'done'
            ? 'bg-emerald-600'
            : 'bg-black/80'}"
        title={download.state === "done" ? "Downloaded to this device" : "Downloading to this device"}>
        <CheckIcon class="size-3" />
        {download.state === "done" ? "Downloaded" : `${percent(download)}%`}
    </span>
{/if}
