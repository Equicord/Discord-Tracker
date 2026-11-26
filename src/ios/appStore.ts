import type { AppStoreRelease } from "../shared/ios.ts";
import { isRecord } from "../shared/tracker.ts";

export const DEFAULT_APPSTORE_LOOKUP_URL = "https://itunes.apple.com/lookup";
export const DISCORD_IOS_BUNDLE_ID = "com.hammerandchisel.discord";

export interface AppStoreLookupOptions {
    readonly lookupUrl: string;
    readonly bundleId: string;
    readonly country: string;
    readonly timeoutMs: number;
    readonly fetch?: typeof fetch;
}

export async function fetchAppStoreRelease(options: AppStoreLookupOptions): Promise<AppStoreRelease> {
    const url = new URL(options.lookupUrl);
    url.searchParams.set("bundleId", options.bundleId);
    url.searchParams.set("country", options.country);
    // Apple's CDN caches lookups for up to a day.
    url.searchParams.set("_", Date.now().toString());

    const response = await (options.fetch ?? fetch)(url, {
        headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) throw new Error(`iTunes lookup failed with HTTP ${response.status}`);
    return parseLookupResponse(await response.json(), options.bundleId);
}

export function parseLookupResponse(body: unknown, bundleId: string): AppStoreRelease {
    const results = isRecord(body) ? body["results"] : undefined;
    if (!Array.isArray(results)) throw new Error("iTunes lookup response has no results array");
    const app: unknown = results.find((result) => isRecord(result) && result["bundleId"] === bundleId) ?? results[0];
    if (!isRecord(app)) throw new Error(`app ${bundleId} not found on the App Store`);

    const version = app["version"];
    if (typeof version !== "string" || version === "") throw new Error("iTunes lookup result has no version");
    const size = Number(app["fileSizeBytes"]);
    return {
        version,
        releasedAt: stringOrNull(app["currentVersionReleaseDate"]),
        minimumOsVersion: stringOrNull(app["minimumOsVersion"]),
        fileSizeBytes: Number.isFinite(size) && size > 0 ? size : null,
        releaseNotes: stringOrNull(app["releaseNotes"]),
    };
}

export function stringOrNull(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}
