import { isRecord, RELEASE_CHANNELS, type ReleaseChannel, type TrackerIndex } from "./tracker.ts";

export interface AndroidRelease {
    readonly versionCode: number;
    readonly version: string;
    readonly versionName: string | null;
    readonly releasedAt: string | null;
    readonly fileSizeBytes: number | null;
    readonly targetSdkVersion: number | null;
    readonly releaseNotes: string | null;
}

export interface AndroidIndex {
    readonly latest: Readonly<Record<ReleaseChannel, AndroidRelease | null>>;
}

export function versionFromCode(versionCode: number): string {
    return `${Math.floor(versionCode / 1000)}.${versionCode % 100}`;
}

export function toTrackerIndex(index: AndroidIndex): TrackerIndex | undefined {
    const { alpha, beta, stable } = index.latest;
    if (alpha === null || beta === null || stable === null) return undefined;
    return { latest: { alpha: alpha.versionCode, beta: beta.versionCode, stable: stable.versionCode } };
}

export class AndroidIndexValidationError extends Error {
    override readonly name = "AndroidIndexValidationError";
}

export function parseAndroidIndex(value: unknown): AndroidIndex {
    const latest = isRecord(value) ? value["latest"] : undefined;
    if (!isRecord(latest)) throw new AndroidIndexValidationError("expected an object with a `latest` object");
    const result = {} as Record<ReleaseChannel, AndroidRelease | null>;
    for (const channel of RELEASE_CHANNELS) {
        const release = latest[channel];
        if (release === null) result[channel] = null;
        else if (isRecord(release)) result[channel] = parseAndroidRelease(release, `latest.${channel}`);
        else throw new AndroidIndexValidationError(`latest.${channel} must be an object or null`);
    }
    return { latest: result };
}

export function parseAndroidRelease(release: Record<string, unknown>, path: string): AndroidRelease {
    const versionCode = release["versionCode"];
    if (typeof versionCode !== "number" || !Number.isSafeInteger(versionCode) || versionCode <= 0) {
        throw new AndroidIndexValidationError(`${path}.versionCode must be a positive integer`);
    }
    const version = release["version"];
    if (typeof version !== "string" || version === "") throw new AndroidIndexValidationError(`${path}.version must be a non-empty string`);
    const string = (key: string): string | null => {
        const value = release[key];
        if (value === null || value === undefined) return null;
        if (typeof value !== "string") throw new AndroidIndexValidationError(`${path}.${key} must be a string or null`);
        return value;
    };
    const number = (key: string): number | null => {
        const value = release[key];
        if (value === null || value === undefined) return null;
        if (typeof value !== "number" || !Number.isFinite(value)) throw new AndroidIndexValidationError(`${path}.${key} must be a number or null`);
        return value;
    };
    return {
        versionCode,
        version,
        versionName: string("versionName"),
        releasedAt: string("releasedAt"),
        fileSizeBytes: number("fileSizeBytes"),
        targetSdkVersion: number("targetSdkVersion"),
        releaseNotes: string("releaseNotes"),
    };
}
