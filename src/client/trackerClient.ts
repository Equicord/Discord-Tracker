import { type AndroidIndex, parseAndroidIndex } from "../shared/android.ts";
import { type CombinedIndex, parseCombinedIndex } from "../shared/combined.ts";
import { type DesktopIndex, parseDesktopIndex } from "../shared/desktop.ts";
import { type IosIndex, parseIosIndex } from "../shared/ios.ts";
import { parseTrackerIndex, type TrackerIndex } from "../shared/tracker.ts";

export class TrackerRequestError extends Error {
    override readonly name = "TrackerRequestError";
    readonly status: number | undefined;

    constructor(message: string, status?: number) {
        super(message);
        this.status = status;
    }
}

export interface TrackerClientOptions {
    readonly baseUrl: string;
    readonly timeoutMs?: number;
    readonly fetch?: typeof fetch;
    readonly legacyPaths?: boolean;
}

export class TrackerClient {
    private readonly baseUrl: string;
    private readonly timeoutMs: number;
    private readonly fetchImpl: typeof fetch;
    private readonly androidPrefix: string;

    constructor(options: TrackerClientOptions) {
        this.baseUrl = options.baseUrl.replace(/\/+$/, "");
        this.timeoutMs = options.timeoutMs ?? 15_000;
        this.fetchImpl = options.fetch ?? fetch;
        this.androidPrefix = options.legacyPaths === true ? "/tracker" : "/android";
    }

    async getIndex(): Promise<CombinedIndex> {
        return parseCombinedIndex(await this.getJson("/index"));
    }

    async getAndroidIndex(): Promise<AndroidIndex> {
        return parseAndroidIndex(await this.getJson("/android/index"));
    }

    async getTrackerIndex(): Promise<TrackerIndex> {
        return parseTrackerIndex(await this.getJson("/tracker/index"));
    }

    async getIosIndex(): Promise<IosIndex> {
        return parseIosIndex(await this.getJson("/ios/index"));
    }

    async getDesktopIndex(): Promise<DesktopIndex> {
        return parseDesktopIndex(await this.getJson("/desktop/index"));
    }

    downloadUrl(versionCode: number | string, split: string): string {
        return `${this.baseUrl}${this.androidPrefix}/download/${encodeURIComponent(String(versionCode))}/${encodeURIComponent(split)}`;
    }

    async resolveDownload(versionCode: number | string, split: string): Promise<string> {
        const response = await this.request(this.downloadUrl(versionCode, split), "manual");
        const location = response.headers.get("location");
        if (response.status === 302 && location !== null) {
            await response.body?.cancel();
            return location;
        }
        throw new TrackerRequestError(await errorMessage(response), response.status);
    }

    private async getJson(path: string): Promise<unknown> {
        const response = await this.request(`${this.baseUrl}${path}`, "follow");
        if (!response.ok) throw new TrackerRequestError(await errorMessage(response), response.status);
        try {
            return await response.json();
        } catch {
            throw new TrackerRequestError("index response is not valid JSON", response.status);
        }
    }

    private async request(url: string, redirect: "follow" | "manual"): Promise<Response> {
        try {
            return await this.fetchImpl(url, { redirect, signal: AbortSignal.timeout(this.timeoutMs) });
        } catch (error) {
            throw new TrackerRequestError(`request failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

async function errorMessage(response: Response): Promise<string> {
    const text = (await response.text().catch(() => "")).trim();
    return text === "" ? `HTTP ${response.status}` : text;
}
