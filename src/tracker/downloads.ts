import type { AppDelivery } from "../gplay/messages.ts";
import { type Architecture, architectureForSplit } from "./architectures.ts";
import { isDownloadableVersionCode, parseVersionCode } from "./versionCode.ts";

export const ERR_INVALID_VERSION_CODE = "invalid version code";
export const ERR_FILE_NOT_FOUND = "file not found";
export const ERR_NOT_REACT_NATIVE = "non react native builds are not permitted";

export type DownloadOutcome =
    | { readonly ok: true; readonly url: string }
    | { readonly ok: false; readonly status: 400 | 404; readonly message: string };

export type DeliveryFetcher = (architecture: Architecture, versionCode: string) => Promise<AppDelivery>;

export interface DownloadResolverOptions {
    readonly fetchDelivery: DeliveryFetcher;
    readonly minVersionCode: bigint;
    readonly allowNonReactNative?: boolean;
    readonly successTtlMs: number;
    readonly errorTtlMs: number;
    readonly now?: () => number;
}

interface ResolvedDelivery {
    readonly baseUrl: string;
    readonly splits: ReadonlyMap<string, string>;
}

type CacheEntry =
    | { readonly expiresAt: number; readonly ok: true; readonly delivery: ResolvedDelivery }
    | { readonly expiresAt: number; readonly ok: false; readonly message: string };

export class DownloadResolver {
    private readonly options: DownloadResolverOptions;
    private readonly now: () => number;
    private readonly cache = new Map<string, CacheEntry>();
    private readonly inFlight = new Map<string, Promise<CacheEntry>>();

    constructor(options: DownloadResolverOptions) {
        this.options = options;
        this.now = options.now ?? Date.now;
    }

    async resolve(rawVersionCode: string, split: string): Promise<DownloadOutcome> {
        const versionCode = parseVersionCode(rawVersionCode);
        if (versionCode === undefined) return { ok: false, status: 400, message: ERR_INVALID_VERSION_CODE };
        if (!isDownloadableVersionCode(versionCode, this.options.minVersionCode)) {
            return { ok: false, status: 404, message: ERR_INVALID_VERSION_CODE };
        }

        const entry = await this.lookup(architectureForSplit(split), versionCode.toString());
        if (!entry.ok) return { ok: false, status: 404, message: entry.message };

        const url = split === "base" ? entry.delivery.baseUrl : entry.delivery.splits.get(split);
        return url === undefined ? { ok: false, status: 404, message: ERR_FILE_NOT_FOUND } : { ok: true, url };
    }

    forgetFailures(versionCode: number): void {
        for (const [key, entry] of this.cache) {
            if (!entry.ok && key.endsWith(`:${versionCode}`)) this.cache.delete(key);
        }
    }

    private async lookup(architecture: Architecture, versionCode: string): Promise<CacheEntry> {
        const key = `${architecture}:${versionCode}`;
        const cached = this.cache.get(key);
        if (cached !== undefined && cached.expiresAt > this.now()) return cached;

        const pending = this.inFlight.get(key);
        if (pending !== undefined) return pending;

        const request = this.fetchEntry(architecture, versionCode).finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, request);
        const entry = await request;
        this.cache.set(key, entry);
        return entry;
    }

    private async fetchEntry(architecture: Architecture, versionCode: string): Promise<CacheEntry> {
        try {
            const delivery = await this.options.fetchDelivery(architecture, versionCode);
            if (delivery.downloadUrl === undefined || (delivery.splits.length === 0 && this.options.allowNonReactNative !== true)) {
                return this.failure(ERR_NOT_REACT_NATIVE);
            }
            return {
                ok: true,
                expiresAt: this.now() + this.options.successTtlMs,
                delivery: {
                    baseUrl: delivery.downloadUrl,
                    splits: new Map(delivery.splits.map((split) => [split.name, split.downloadUrl])),
                },
            };
        } catch (error) {
            return this.failure(error instanceof Error ? error.message : String(error));
        }
    }

    private failure(message: string): CacheEntry {
        return { ok: false, expiresAt: this.now() + this.options.errorTtlMs, message };
    }
}
