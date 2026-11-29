<script lang="ts">
    /**
     * Delete one or more library titles, after asking. Used on the title pages
     * and for the library's multi-select, so the warning is the same.
     */
    import { toast } from "svelte-sonner";
    import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
    import { Button } from "$lib/components/ui/button/index.js";
    import Loader2 from "@lucide/svelte/icons/loader-2";
    import { invalidateAll } from "$app/navigation";
    import { remove_items } from "../../../../routes/(protected)/library/library.remote";
    import { type Snippet } from "svelte";

    interface Props {
        title: string | null | undefined;
        ids: (string | number | null | undefined)[];
        variant?:
            | "ghost"
            | "default"
            | "link"
            | "destructive"
            | "outline"
            | "secondary"
            | undefined;
        size?: "default" | "sm" | "lg" | "icon" | "icon-sm" | "icon-lg" | undefined;
        class?: string;
        children?: Snippet;
        /** After a successful delete. Without it the page's data is reloaded. */
        onDeleted?: () => void | Promise<void>;
    }
    let { title, ids, variant = "ghost", size = "sm", children, onDeleted, ...restProps }: Props =
        $props();

    const validIds = $derived(
        ids.filter((id): id is string | number => id !== null && id !== undefined).map(String)
    );
    const many = $derived(validIds.length > 1);

    let open = $state(false);
    let loading = $state(false);

    async function remove() {
        loading = true;
        try {
            await remove_items({ ids: validIds });
            toast.success(many ? `Deleted ${validIds.length} titles` : "Title deleted");
            open = false;
            await (onDeleted ? onDeleted() : invalidateAll());
        } catch (e) {
            toast.error(e instanceof Error && e.message ? e.message : "Could not delete");
        } finally {
            loading = false;
        }
    }
</script>

<AlertDialog.Root bind:open>
    <AlertDialog.Trigger>
        {#snippet child({ props })}
            <Button {variant} {size} {...restProps} {...props} disabled={!validIds.length}>
                {#if children}
                    {@render children()}
                {:else}
                    Delete
                {/if}
            </Button>
        {/snippet}
    </AlertDialog.Trigger>
    <AlertDialog.Content class="border border-white/10 bg-zinc-950/95 backdrop-blur-2xl">
        <AlertDialog.Header>
            <AlertDialog.Title>
                {many ? `Delete ${validIds.length} titles?` : `Delete "${title ?? "this title"}"?`}
            </AlertDialog.Title>
            <AlertDialog.Description>
                {many ? "They are" : "It is"} removed from your library, along with any watch state
                kept with {many ? "them" : "it"}. Anything waiting to be redownloaded is taken out of
                the queue, and unfinished TorBox downloads are cancelled. Finished files on TorBox and
                copies downloaded to a phone are kept. This cannot be undone.
            </AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
            <AlertDialog.Cancel disabled={loading}>Cancel</AlertDialog.Cancel>
            <!-- A plain button: the dialog stays open until the server has answered. -->
            <Button variant="destructive" disabled={loading} onclick={remove}>
                {#if loading}
                    <Loader2 class="mr-1 inline-block size-4 animate-spin" />
                {/if}
                Delete
            </Button>
        </AlertDialog.Footer>
    </AlertDialog.Content>
</AlertDialog.Root>
