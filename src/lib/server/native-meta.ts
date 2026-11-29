/**
 * Everything the Mux Shell app keeps beside a download so it can show the
 * title with NO connection: the shape is the app's `Details` (Models.kt),
 * deliberately app-neutral so another app can fill it in the same way.
 *
 * No performer pictures, by the owner's instruction: the cast is names only.
 * Images are app-relative or absolute; the app fetches and stores them.
 */

export interface DownloadDetails {
    title: string;
    description: string | null;
    date: string | null;
    /** Seconds. */
    runtime: number | null;
    studio: string | null;
    network: string | null;
    /** Out of five; null when nobody rated it. */
    rating: number | null;
    imdbRating: number | null;
    imdbVotes: number | null;
    tags: string[];
    cast: string[];
    directors: string[];
    poster: string | null;
    backdrop: string | null;
    facts: { label: string; value: string }[];
    /** Creators only: what goes under the name on their page. */
    handle?: string | null;
    verified?: boolean;
    sites?: number | null;
    /** App pages that ARE this title: how a web video downloaded from one joins it. */
    pages?: string[];
}

type Json = Record<string, any>;

const names = (list: unknown): string[] =>
    Array.isArray(list)
        ? [...new Set(list.map((x) => (typeof x === "string" ? x : String((x as Json)?.name ?? ""))).filter(Boolean))]
        : [];

const text = (value: unknown): string | null => {
    const s = value === null || value === undefined ? "" : String(value).trim();
    return s && s !== "None" ? s : null;
};

const positive = (value: unknown): number | null => (Number(value) > 0 ? Number(value) : null);

/** A library item, with TPDB's record and the title extras where there are any. */
export function titleDetails(
    item: Json,
    tpdb: Json | null,
    extras: { imdb_rating?: number | null; imdb_votes?: number | null } | null,
    art: { backdrop: string | null; cast: string[] }
): DownloadDetails {
    const record = tpdb ?? {};
    const site = (record.site ?? {}) as Json;
    const date = text(record.date) ?? text(item.aired_at)?.slice(0, 10) ?? null;
    const network = text(site.network?.name) ?? text(site.parent?.name);
    const studio = text(site.name) ?? text(item.site_name);

    const uuid = text(item.tpdb_id);

    return {
        pages: [
            ...(uuid ? [`/details/tpdb/movie/${uuid}`, `/details/tpdb/tv/${uuid}`] : []),
            ...(item.id ? [`/details/riven/${item.id}`] : [])
        ],
        title: text(record.title) ?? text(item.title) ?? "Untitled",
        description: text(record.description) ?? text(item.overview),
        date,
        runtime: positive(record.duration),
        studio,
        network: network === studio ? null : network,
        rating: positive(record.rating) ?? positive(item.rating),
        imdbRating: positive(extras?.imdb_rating),
        imdbVotes: positive(extras?.imdb_votes),
        tags: names(record.tags).length ? names(record.tags) : names(item.genres),
        cast: art.cast.length ? art.cast : names(record.performers).length ? names(record.performers) : names(item.performers),
        directors: names(record.directors),
        poster: text(record.poster) ?? text(record.posters?.large) ?? text(record.image) ?? text(item.poster_path),
        // Without a real 16:9 image: a scene's `background` is a still, but a
        // movie's is the tall box cover, which a wide banner would butcher.
        backdrop:
            art.backdrop ??
            (record.type === "Movie" ? null : (text(record.background?.full) ?? text(record.background?.large))),
        facts: [
            ["Format", record.format],
            ["SKU", record.sku],
            ["Content rating", item.content_rating],
            ["Type", record.type]
        ]
            .map(([label, value]) => ({ label: String(label), value: text(value) ?? "" }))
            .filter((fact) => fact.value)
    };
}

/** An OnlyFans creator, for the creator's own tile and page offline. */
export function creatorDetails(account: Json): DownloadDetails {
    const count = (label: string, value: unknown) =>
        value === null || value === undefined ? null : { label, value: Number(value).toLocaleString("en-US") };

    return {
        title: text(account.display_name) ?? text(account.handle) ?? "Creator",
        description: text(account.bio),
        date: null,
        runtime: null,
        studio: null,
        network: null,
        rating: null,
        imdbRating: null,
        imdbVotes: null,
        tags: [],
        cast: [],
        directors: [],
        poster: text(account.avatar_url),
        backdrop: text(account.header_url),
        handle: text(account.of_username) ?? text(account.handle),
        verified: !!account.is_verified,
        sites: positive(account.source_count),
        facts: [
            text(account.location) ? { label: "Location", value: String(account.location) } : null,
            text(account.of_url) ? { label: "Profile", value: String(account.of_url) } : null,
            count("Posts", account.posts_count),
            count("Photos", account.photos_count),
            count("Videos", account.videos_count),
            count("Likes", account.likes_count)
        ].filter((fact): fact is { label: string; value: string } => !!fact)
    };
}
