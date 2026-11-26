export const RELEASE_CHANNELS = ["alpha", "beta", "stable"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export interface TrackerIndex {
    readonly latest: Readonly<Record<ReleaseChannel, number>>;
}

export function releaseChannelOf(versionCode: number): ReleaseChannel | undefined {
    if (!Number.isSafeInteger(versionCode) || versionCode <= 0) return undefined;
    switch (Math.floor(versionCode / 100) % 10) {
        case 0:
            return "stable";
        case 1:
            return "beta";
        case 2:
            return "alpha";
        default:
            return undefined;
    }
}

export class TrackerIndexValidationError extends Error {
    override readonly name = "TrackerIndexValidationError";
}

export function parseTrackerIndex(value: unknown): TrackerIndex {
    if (!isRecord(value) || !isRecord(value["latest"])) {
        throw new TrackerIndexValidationError("expected an object with a `latest` object");
    }
    const latestInput = value["latest"];
    const latest = {} as Record<ReleaseChannel, number>;
    for (const channel of RELEASE_CHANNELS) {
        const code = latestInput[channel];
        if (typeof code !== "number" || !Number.isSafeInteger(code) || code <= 0) {
            throw new TrackerIndexValidationError(`latest.${channel} must be a positive integer`);
        }
        latest[channel] = code;
    }
    return { latest };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
