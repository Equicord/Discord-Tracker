import { resolve } from "path";
import { DEFAULT_DISCORD_API_URL } from "./desktop/discord.ts";
import { DEFAULT_GOOGLE_PLAY_BASE_URL, type PlayCredentials } from "./gplay/client.ts";
import { DEFAULT_APPSTORE_LOOKUP_URL, DISCORD_IOS_BUNDLE_ID } from "./ios/appStore.ts";
import { DEFAULT_TESTFLIGHT_BASE_URL, DISCORD_TESTFLIGHT_JOIN_URL, type TestFlightSession } from "./ios/testFlight.ts";
import { RELEASE_CHANNELS, type ReleaseChannel } from "./shared/tracker.ts";
import { DEFAULT_MIN_VERSION_CODE } from "./tracker/versionCode.ts";

export interface Config {
    readonly port: number;
    readonly host: string | undefined;
    readonly redirectUrl: string | undefined;
    readonly dataDir: string;
    readonly accounts: Readonly<Partial<Record<ReleaseChannel, PlayCredentials>>>;
    readonly downloadAccounts: readonly ReleaseChannel[];
    readonly pollIntervalMs: number;
    readonly minVersionCode: bigint;
    readonly allowNonReactNative: boolean;
    readonly downloadCacheTtlMs: number;
    readonly downloadErrorTtlMs: number;
    readonly googlePlayBaseUrl: string;
    readonly googlePlayTimeoutMs: number;
    readonly ios: IosConfig;
    readonly desktop: { readonly enabled: boolean; readonly apiUrl: string; readonly timeoutMs: number };
    readonly notify: { readonly urls: readonly string[]; readonly secret: string } | undefined;
}

export interface IosConfig {
    readonly bundleId: string;
    readonly appStore: { readonly enabled: boolean; readonly country: string; readonly lookupUrl: string };
    readonly testFlight: {
        readonly session: TestFlightSession | undefined;
        readonly joinUrl: string | undefined;
        readonly apiBaseUrl: string;
    };
    readonly timeoutMs: number;
}

export class ConfigError extends Error {
    override readonly name = "ConfigError";
}

type Env = Readonly<Record<string, string | undefined>>;

export function loadConfig(env: Env): Config {
    const problems: string[] = [];
    const read = (name: string): string | undefined => {
        const value = env[name]?.trim();
        return value === undefined || value === "" ? undefined : value;
    };
    const number = (name: string, fallback: number, min: number): number => {
        const raw = read(name);
        if (raw === undefined) return fallback;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < min) {
            problems.push(`${name} must be a number >= ${min}, got "${raw}"`);
            return fallback;
        }
        return value;
    };
    const url = (name: string): string | undefined => {
        const raw = read(name);
        if (raw === undefined) return undefined;
        try {
            const parsed = new URL(raw);
            if (parsed.protocol === "http:" || parsed.protocol === "https:") return raw;
        } catch {
            // reported below
        }
        problems.push(`${name} must be an absolute http(s) URL, got "${raw}"`);
        return undefined;
    };

    const accounts: Partial<Record<ReleaseChannel, PlayCredentials>> = {};
    for (const channel of RELEASE_CHANNELS) {
        const prefix = `GPLAY_${channel.toUpperCase()}`;
        const email = read(`${prefix}_EMAIL`);
        const aasToken = read(`${prefix}_AAS_TOKEN`);
        if (email !== undefined && aasToken !== undefined) accounts[channel] = { email, aasToken };
        else if (email !== undefined || aasToken !== undefined) {
            problems.push(`${prefix}_EMAIL and ${prefix}_AAS_TOKEN must be set together`);
        }
    }

    const configuredChannels = RELEASE_CHANNELS.filter((channel) => accounts[channel] !== undefined);
    const defaultDownloadAccount = configuredChannels.includes("alpha") ? "alpha" : configuredChannels[0];
    let downloadAccounts: readonly ReleaseChannel[] = defaultDownloadAccount === undefined ? [] : [defaultDownloadAccount];
    const requestedDownloadAccount = read("DOWNLOAD_ACCOUNT");
    if (requestedDownloadAccount === "all") {
        downloadAccounts = configuredChannels;
    } else if (requestedDownloadAccount !== undefined) {
        const match = configuredChannels.find((channel) => channel === requestedDownloadAccount);
        if (match === undefined) problems.push(`DOWNLOAD_ACCOUNT "${requestedDownloadAccount}" has no configured account`);
        else downloadAccounts = [match];
    }

    const boolean = (name: string, fallback: boolean): boolean => {
        const raw = read(name)?.toLowerCase();
        if (raw === undefined) return fallback;
        if (raw === "true" || raw === "1") return true;
        if (raw === "false" || raw === "0") return false;
        problems.push(`${name} must be true or false, got "${raw}"`);
        return fallback;
    };

    const accountId = read("TF_ACCOUNT_ID");
    const sessionId = read("TF_SESSION_ID");
    const sessionDigest = read("TF_SESSION_DIGEST");
    let session: TestFlightSession | undefined;
    if (accountId !== undefined && sessionId !== undefined && sessionDigest !== undefined) {
        const optional = {
            userAgent: read("TF_USER_AGENT"),
            storeFront: read("TF_APPLE_STORE_FRONT"),
            // Older .env files spell it TF_APPLE_DEVICE_MODAL.
            deviceModel: read("TF_APPLE_DEVICE_MODEL") ?? read("TF_APPLE_DEVICE_MODAL"),
            requestId: read("TF_REQUEST_ID"),
            amdM: read("TF_AMD_M"),
        };
        session = { accountId, sessionId, sessionDigest, ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)) };
    } else if (accountId !== undefined || sessionId !== undefined || sessionDigest !== undefined) {
        problems.push("TF_ACCOUNT_ID, TF_SESSION_ID and TF_SESSION_DIGEST must be set together");
    }

    const notifyUrls = (read("NOTIFY_WEBHOOK_URL") ?? "").split(",").map((raw) => raw.trim()).filter((raw) => raw !== "");
    for (const raw of notifyUrls) {
        let valid = false;
        try {
            const { protocol } = new URL(raw);
            valid = protocol === "http:" || protocol === "https:";
        } catch {
            // reported below
        }
        if (!valid) problems.push(`NOTIFY_WEBHOOK_URL must be a comma-separated list of absolute http(s) URLs, got "${raw}"`);
    }
    const notifySecret = read("NOTIFY_WEBHOOK_SECRET");
    if ((notifyUrls.length === 0) !== (notifySecret === undefined)) {
        problems.push("NOTIFY_WEBHOOK_URL and NOTIFY_WEBHOOK_SECRET must be set together");
    }

    let minVersionCode = DEFAULT_MIN_VERSION_CODE;
    const rawMinVersion = read("MIN_VERSION_CODE");
    if (rawMinVersion !== undefined) {
        if (/^\d+$/.test(rawMinVersion)) minVersionCode = BigInt(rawMinVersion);
        else problems.push(`MIN_VERSION_CODE must be a non-negative integer, got "${rawMinVersion}"`);
    }

    const config: Config = {
        port: number("PORT", 8080, 0),
        host: read("HOST"),
        redirectUrl: url("REDIRECT_URL"),
        dataDir: resolve(read("DATA_DIR") ?? "data"),
        accounts,
        downloadAccounts,
        pollIntervalMs: number("INDEX_POLL_INTERVAL_MINUTES", 15, 1) * 60_000,
        minVersionCode,
        allowNonReactNative: boolean("ALLOW_NON_REACT_NATIVE", false),
        downloadCacheTtlMs: number("DOWNLOAD_CACHE_TTL_HOURS", 22, 0) * 3_600_000,
        downloadErrorTtlMs: number("DOWNLOAD_ERROR_TTL_MINUTES", 15, 0) * 60_000,
        googlePlayBaseUrl: url("GPLAY_API_BASE_URL") ?? DEFAULT_GOOGLE_PLAY_BASE_URL,
        googlePlayTimeoutMs: number("GPLAY_TIMEOUT_MS", 30_000, 1),
        ios: {
            bundleId: read("IOS_BUNDLE_ID") ?? DISCORD_IOS_BUNDLE_ID,
            appStore: {
                enabled: boolean("APPSTORE_ENABLED", true),
                country: read("APPSTORE_COUNTRY") ?? "us",
                lookupUrl: url("APPSTORE_LOOKUP_URL") ?? DEFAULT_APPSTORE_LOOKUP_URL,
            },
            testFlight: {
                session,
                joinUrl: boolean("TESTFLIGHT_JOIN_CHECK", true) ? (url("TESTFLIGHT_JOIN_URL") ?? DISCORD_TESTFLIGHT_JOIN_URL) : undefined,
                apiBaseUrl: url("TESTFLIGHT_API_BASE_URL") ?? DEFAULT_TESTFLIGHT_BASE_URL,
            },
            timeoutMs: number("IOS_TIMEOUT_MS", 30_000, 1),
        },
        desktop: {
            enabled: boolean("DESKTOP_ENABLED", true),
            apiUrl: url("DISCORD_API_URL") ?? DEFAULT_DISCORD_API_URL,
            timeoutMs: number("DESKTOP_TIMEOUT_MS", 30_000, 1),
        },
        notify: notifyUrls.length > 0 && notifySecret !== undefined ? { urls: notifyUrls, secret: notifySecret } : undefined,
    };

    if (problems.length > 0) throw new ConfigError(`invalid configuration:\n  - ${problems.join("\n  - ")}`);
    return config;
}
