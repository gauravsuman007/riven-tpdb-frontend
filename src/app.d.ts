// eslint-disable-next-line @typescript-eslint/no-unused-vars
declare const __APP_VERSION__: string;

declare global {
    namespace App {
        interface Locals {
            user: import("$lib/server/auth").SessionValidationResult["user"];
            session: import("$lib/server/auth").SessionValidationResult["session"];
            backendUrl: string;
            apiKey: string;
        }
    }

    // Navigator User-Agent Client Hints API
    interface NavigatorUABrandVersion {
        readonly brand: string;
        readonly version: string;
    }

    interface NavigatorUAData {
        readonly platform: string;
        readonly mobile: boolean;
        readonly brands: ReadonlyArray<NavigatorUABrandVersion>;
    }

    interface Navigator {
        readonly userAgentData?: NavigatorUAData;
    }

    // Bridge injected by lib/server/jellyfin/bundle.ts into the Jellyfin
    // WebView shells (official Android app, LG webOS). Undefined everywhere
    // else -- a normal browser never has this.
    interface Window {
        /** The Mux Shell Android app's bridge (`mux-shell-android`); see `$lib/native-shell`. */
        MuxNative?: {
            version: () => number;
            capabilities: () => string;
            enqueue: (json: string) => string;
            status: (app: string) => string;
            cancel: (id: string) => void;
            pause: (id: string) => void;
            resume: (id: string) => void;
            openOffline: (app: string | null) => void;
            play: (json: string) => boolean;
            openExternal: (json: string) => boolean;
            defaultPlayer: () => "builtin" | "external" | "web";
            registerApp: (json: string) => void;
            openSettings: () => void;
            /** This phone's downloads for an app, as JSON. Shell 0.2.0 and later. */
            downloads?: (app: string) => string;
            playDownload?: (id: string) => boolean;
            /** True when a downloaded copy has taken over. Shell 0.3.0 and later. */
            playLocal?: (app: string, key: string, startAt: number) => boolean;
            /** A short native toast. Shell 0.1.1 and later. */
            notify?: (text: string) => void;
            /** A native dialog that stays until dismissed. Shell 0.1.2 and later. */
            alert?: (title: string, message: string) => void;
        };
        /** Returns true when the page consumed the shell's back gesture. */
        __aasmaanBack?: () => boolean;
        RivenNative?: {
            /** False when the human chose the "webui" player: use our own. */
            available: () => boolean;
            play: (itemId: string, startPositionTicks?: number) => boolean;
            /** True when the human chose "external" (VLC/MX Player). */
            externalPlayerSelected: () => boolean;
            /**
             * Hands a raw media URL to the OS, bypassing Jellyfin.
             *
             * Cannot produce a media-player chooser: the intent carries no
             * MIME type, so Android resolves an http URL by scheme and a
             * browser wins. Prefer `playDirect` and keep this as the fallback
             * for a shell with no player bridge.
             */
            openExternal: (url: string) => boolean;
            /**
             * Plays a video by Jellyfin item id through whichever native
             * player is selected. This is the path that produces a chooser,
             * because ExternalPlayer.initPlayer() sets the "video/*" type.
             * False when no native player bridge is enabled.
             */
            playDirect: (itemIds: string | string[], done?: (ok: boolean) => void) => boolean;
            /**
             * Sends one video to an external app regardless of the client's
             * default player. False only when the shell exposes no
             * ExternalPlayer bridge.
             */
            /**
             * One id, or every file of a multi-file release in order --
             * `PlayOptions.ids` is a list, so the player builds the queue.
             */
            openInExternalPlayer: (
                itemIds: string | string[],
                done?: (ok: boolean) => void
            ) => boolean;
            /**
             * Asks the native activity to hide the system UI and lock to
             * landscape. Returns false outside the shell, where the ordinary
             * Fullscreen API is the right path instead.
             */
            enableFullscreen: () => boolean;
            disableFullscreen: () => boolean;
            /**
             * Whether the client can be sent back to its server-selection
             * screen. False outside the Jellyfin shell.
             */
            serverSelectionAvailable: () => boolean;
            openServerSelection: () => boolean;
            /** Whether this shell can open its own native settings screen. */
            settingsAvailable: () => boolean;
            /** Opens them -- where the player type (web/integrated/external) lives. */
            openSettings: () => boolean;
        };
    }
}

export {};
