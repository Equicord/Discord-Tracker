import type { TestFlightAvailability, TestFlightRelease } from "../shared/ios.ts";
import { isRecord } from "../shared/tracker.ts";
import { stringOrNull } from "./appStore.ts";

export const DEFAULT_TESTFLIGHT_BASE_URL = "https://testflight.apple.com";
export const DISCORD_TESTFLIGHT_JOIN_URL = "https://testflight.apple.com/join/gdE4pRzI";

export interface TestFlightSession {
    readonly accountId: string;
    readonly sessionId: string;
    readonly sessionDigest: string;
    readonly userAgent?: string;
    readonly storeFront?: string;
    readonly deviceModel?: string;
    readonly requestId?: string;
    readonly amdM?: string;
}

export interface TestFlightApiOptions {
    readonly baseUrl: string;
    readonly timeoutMs: number;
    readonly fetch?: typeof fetch;
}

export class TestFlightApiError extends Error {
    override readonly name = "TestFlightApiError";
    readonly status: number | undefined;
    readonly statusText: string | undefined;

    constructor(message: string, status?: number, statusText?: string) {
        super(message);
        this.status = status;
        this.statusText = statusText;
    }
}

export async function fetchTestFlightApps(session: TestFlightSession, options: TestFlightApiOptions): Promise<unknown> {
    const url = `${options.baseUrl.replace(/\/+$/, "")}/v3/accounts/${encodeURIComponent(session.accountId)}/apps`;
    let response: Response;
    try {
        response = await (options.fetch ?? fetch)(url, { headers: testFlightHeaders(session), signal: AbortSignal.timeout(options.timeoutMs) });
    } catch (error) {
        throw new TestFlightApiError(`failed to reach TestFlight: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
        const hint = response.status === 401 || response.status === 403 ? " (session expired or invalid: recapture the TF_* headers)" : "";
        throw new TestFlightApiError(`TestFlight API responded ${response.status} ${response.statusText}${hint}`, response.status, response.statusText);
    }
    try {
        return await response.json();
    } catch {
        throw new TestFlightApiError("TestFlight API returned invalid JSON", response.status, response.statusText);
    }
}

export function testFlightHeaders(session: TestFlightSession): Record<string, string> {
    const headers: Record<string, string> = {
        Accept: "application/json",
        "Accept-Language": "en",
        "Content-Type": "application/json",
        "X-Session-Id": session.sessionId,
        "X-Session-Digest": session.sessionDigest,
    };
    const optional: [string, string | undefined][] = [
        ["User-Agent", session.userAgent],
        ["X-Apple-Store-Front", session.storeFront],
        ["X-Apple-TA-Device", session.deviceModel],
        ["X-Apple-Device-Model", session.deviceModel],
        ["X-Request-Id", session.requestId],
        ["X-Apple-AMD-M", session.amdM],
    ];
    for (const [name, value] of optional) if (value !== undefined) headers[name] = value;
    return headers;
}

export function extractTestFlightRelease(body: unknown, bundleId: string): TestFlightRelease | undefined {
    const apps = isRecord(body) ? body["data"] : undefined;
    const app: unknown = Array.isArray(apps) ? apps.find((entry) => isRecord(entry) && entry["bundleId"] === bundleId) : undefined;
    const platforms = isRecord(app) ? app["platforms"] : undefined;
    const platform: unknown = Array.isArray(platforms) ? platforms[0] : undefined;
    const build = isRecord(platform) ? platform["build"] : undefined;
    if (!isRecord(build)) return undefined;

    const version = stringOrNull(build["cfBundleShortVersion"]);
    const buildNumber = build["cfBundleVersion"];
    const buildString = typeof buildNumber === "number" ? String(buildNumber) : stringOrNull(buildNumber);
    if (version === null || buildString === null) return undefined;

    const size = build["fileSizeUncompressed"];
    return {
        version,
        build: buildString,
        releasedAt: stringOrNull(build["releaseDate"]),
        expiresAt: stringOrNull(build["expiration"]),
        fileSizeBytes: typeof size === "number" && Number.isFinite(size) ? size : null,
        whatsNew: stringOrNull(build["whatsNew"]),
    };
}

export async function fetchTestFlightAvailability(joinUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<TestFlightAvailability> {
    let response: Response;
    try {
        response = await fetchImpl(joinUrl, { headers: { "Accept-Language": "en-US,en" }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        return "unknown";
    }
    if (response.status === 404) return "notfound";
    if (response.status === 429) return "ratelimited";
    if (!response.ok) return "unknown";
    return availabilityFromJoinPage(await response.text());
}

export function availabilityFromJoinPage(html: string): TestFlightAvailability {
    if (html.includes("This beta is full.")) return "full";
    if (html.includes("This beta isn't accepting any new testers right now.")) return "closed";
    if (html.includes("Join the Beta")) return "open";
    return "unknown";
}
