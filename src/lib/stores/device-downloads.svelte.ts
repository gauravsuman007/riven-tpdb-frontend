import { listDownloads, type DeviceDownload } from "$lib/native-shell";

/**
 * What THIS device has downloaded. It lives on the phone, not the server, so
 * it differs between devices and is read from the app through its bridge.
 * Empty and `available: false` in any ordinary browser.
 */
class DeviceDownloads {
    available = $state(false);
    items = $state<DeviceDownload[]>([]);
    private byKey = $derived(new Map(this.items.map((item) => [item.key, item])));
    private timer: ReturnType<typeof setTimeout> | null = null;
    private last = "";

    /** Start following the phone's list. Safe to call more than once. */
    start(): () => void {
        const wake = () => document.visibilityState === "visible" && this.refresh();
        document.addEventListener("visibilitychange", wake);
        window.addEventListener("focus", wake);
        this.refresh();
        return () => {
            document.removeEventListener("visibilitychange", wake);
            window.removeEventListener("focus", wake);
            if (this.timer) clearTimeout(this.timer);
        };
    }

    refresh(): void {
        if (this.timer) clearTimeout(this.timer);
        const list = listDownloads();
        if (list === null) return;
        this.available = true;
        const text = JSON.stringify(list);
        // Assigning only on change keeps every poster badge from re-rendering each tick.
        if (text !== this.last) {
            this.last = text;
            this.items = list;
        }
        // Brisk while something is moving, lazy otherwise.
        const busy = list.some((d) => ["queued", "preparing", "downloading"].includes(d.state));
        this.timer = setTimeout(() => this.refresh(), busy ? 2000 : 8000);
    }

    get(key: string | null | undefined): DeviceDownload | undefined {
        return key ? this.byKey.get(key) : undefined;
    }

    library(itemId: number | null | undefined): DeviceDownload | undefined {
        return itemId ? this.byKey.get(`media:${itemId}`) : undefined;
    }
}

export const deviceDownloads = new DeviceDownloads();

export function percent(d: DeviceDownload): number {
    return d.total > 0 ? Math.min(100, Math.floor((d.done * 100) / d.total)) : 0;
}
