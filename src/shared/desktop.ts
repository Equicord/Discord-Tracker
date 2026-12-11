import { isRecord } from "./tracker.ts";

export const DESKTOP_CHANNELS = ["stable", "ptb", "canary"] as const;
export type DesktopChannel = (typeof DESKTOP_CHANNELS)[number];

export const DESKTOP_PLATFORMS = ["win", "osx", "linux"] as const;
export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];

export const DESKTOP_ARCHES = { win: ["x64", "arm64"], osx: ["universal"], linux: ["x64"] } as const;
export type DesktopArch = (typeof DESKTOP_ARCHES)[DesktopPlatform][number];

export const PHOENIX_CHANNELS = ["stable", "ptb", "canary", "development"] as const;
export type PhoenixChannel = (typeof PHOENIX_CHANNELS)[number];

export const PHOENIX_ARCHES = ["x64", "arm64"] as const;
export type PhoenixArch = (typeof PHOENIX_ARCHES)[number];

export const LINUX_FORMATS =["deb", "tar.gz", "rpm", "pkg.tar.zst"] as const;
export type LinuxFormat = (typeof LINUX_FORMATS)[number];

export interface WebBuild {
    readonly buildNumber: number;
    readonly versionHash: string;
    readonly firstSeenAt: string;
}

export interface DesktopHostRelease {
    readonly version: string;
    readonly url: string;
    readonly formats?: { readonly [F in LinuxFormat]: string };
    readonly firstSeenAt: string;
}

export type DesktopChannelIndex = { readonly web: WebBuild | null } & {
    readonly [P in DesktopPlatform]: { readonly [A in (typeof DESKTOP_ARCHES)[P][number]]: DesktopHostRelease | null };
};

export type PhoenixIndex = { readonly [C in PhoenixChannel]: { readonly [P in DesktopPlatform]: { readonly [A in PhoenixArch]: DesktopHostRelease | null } } };

export interface DesktopIndex {
    readonly latest: { readonly [C in DesktopChannel]: DesktopChannelIndex };
    readonly phoenix: PhoenixIndex;
}

export class DesktopIndexValidationError extends Error {
    override readonly name = "DesktopIndexValidationError";
}

export function emptyDesktopChannel(): DesktopChannelIndex {
    return { web: null, win: { x64: null, arm64: null }, osx: { universal: null }, linux: { x64: null } };
}

export function parseDesktopIndex(value: unknown): DesktopIndex {
    if (!isRecord(value) || !isRecord(value["latest"])) throw new DesktopIndexValidationError("expected an object with a `latest` object");
    const latest = value["latest"];
    const channels = Object.fromEntries(DESKTOP_CHANNELS.map((channel) => {
        const entry = latest[channel];
        if (!isRecord(entry)) throw new DesktopIndexValidationError(`latest.${channel} must be an object`);
        const path = `latest.${channel}`;
        return [channel, {
            web: nullable(entry["web"], `${path}.web`, parseWebBuild),
            ...Object.fromEntries(DESKTOP_PLATFORMS.map((platform) => {
                const builds = entry[platform] ?? {};
                if (!isRecord(builds)) throw new DesktopIndexValidationError(`${path}.${platform} must be an object`);
                return [platform, Object.fromEntries(DESKTOP_ARCHES[platform].map((arch) => [
                    arch,
                    nullable(builds[arch], `${path}.${platform}.${arch}`, parseDesktopHostRelease),
                ]))];
            })),
        }];
    }));
    const phoenix = value["phoenix"] ?? {};
    if (!isRecord(phoenix)) throw new DesktopIndexValidationError("phoenix must be an object");
    return {
        latest: channels as DesktopIndex["latest"],
        phoenix: Object.fromEntries(PHOENIX_CHANNELS.map((channel) => {
            const platforms = phoenix[channel] ?? {};
            if (!isRecord(platforms)) throw new DesktopIndexValidationError(`phoenix.${channel} must be an object`);
            return [channel, Object.fromEntries(DESKTOP_PLATFORMS.map((platform) => {
                const builds = platforms[platform] ?? {};
                if (!isRecord(builds)) throw new DesktopIndexValidationError(`phoenix.${channel}.${platform} must be an object`);
                return [platform, Object.fromEntries(PHOENIX_ARCHES.map((arch) => [
                    arch,
                    nullable(builds[arch], `phoenix.${channel}.${platform}.${arch}`, parseDesktopHostRelease),
                ]))];
            }))];
        })) as PhoenixIndex,
    };
}

export function parseWebBuild(value: Record<string, unknown>, path = "web"): WebBuild {
    const buildNumber = value["buildNumber"];
    if (typeof buildNumber !== "number" || !Number.isSafeInteger(buildNumber) || buildNumber <= 0) {
        throw new DesktopIndexValidationError(`${path}.buildNumber must be a positive integer`);
    }
    return { buildNumber, versionHash: requiredString(value, "versionHash", path), firstSeenAt: requiredString(value, "firstSeenAt", path) };
}

export function parseDesktopHostRelease(value: Record<string, unknown>, path = "host"): DesktopHostRelease {
    const formats = value["formats"];
    if (formats !== undefined && !isRecord(formats)) throw new DesktopIndexValidationError(`${path}.formats must be an object`);
    return {
        version: requiredString(value, "version", path),
        url: requiredString(value, "url", path),
        ...(formats === undefined ? {} : {
            formats: Object.fromEntries(LINUX_FORMATS.map((format) => [format, requiredString(formats, format, `${path}.formats`)])) as Record<LinuxFormat, string>,
        }),
        firstSeenAt: requiredString(value, "firstSeenAt", path),
    };
}

function nullable<T>(value: unknown, path: string, parse: (record: Record<string, unknown>, path: string) => T): T | null {
    if (value === null || value === undefined) return null;
    if (!isRecord(value)) throw new DesktopIndexValidationError(`${path} must be an object or null`);
    return parse(value, path);
}

function requiredString(record: Record<string, unknown>, key: string, path: string): string {
    const value = record[key];
    if (typeof value !== "string" || value === "") throw new DesktopIndexValidationError(`${path}.${key} must be a non-empty string`);
    return value;
}
