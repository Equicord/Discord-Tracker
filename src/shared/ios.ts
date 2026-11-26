import { isRecord } from "./tracker.ts";

export interface AppStoreRelease {
    readonly version: string;
    readonly releasedAt: string | null;
    readonly minimumOsVersion: string | null;
    readonly fileSizeBytes: number | null;
    readonly releaseNotes: string | null;
}

export interface TestFlightRelease {
    readonly version: string;
    readonly build: string;
    readonly releasedAt: string | null;
    readonly expiresAt: string | null;
    readonly fileSizeBytes: number | null;
    readonly whatsNew: string | null;
}

export const TESTFLIGHT_AVAILABILITY = ["open", "full", "closed", "notfound", "ratelimited", "unknown"] as const;
export type TestFlightAvailability = (typeof TESTFLIGHT_AVAILABILITY)[number];

export interface TestFlightProgram {
    readonly joinUrl: string;
    readonly status: TestFlightAvailability;
    readonly checkedAt: string;
}

export interface IosIndex {
    readonly latest: {
        readonly appstore: AppStoreRelease | null;
        readonly testflight: TestFlightRelease | null;
    };
    readonly testflight: TestFlightProgram | null;
}

export function compareVersions(a: string, b: string): number {
    const left = a.split(".").map(toNumber);
    const right = b.split(".").map(toNumber);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const difference = (left[i] ?? 0) - (right[i] ?? 0);
        if (difference !== 0) return Math.sign(difference);
    }
    return 0;
}

function toNumber(part: string): number {
    const value = Number.parseInt(part, 10);
    return Number.isFinite(value) ? value : 0;
}

export class IosIndexValidationError extends Error {
    override readonly name = "IosIndexValidationError";
}

export function parseIosIndex(value: unknown): IosIndex {
    if (!isRecord(value) || !isRecord(value["latest"])) throw new IosIndexValidationError("expected an object with a `latest` object");
    const latest = value["latest"];
    return {
        latest: {
            appstore: nullable(latest["appstore"], "latest.appstore", parseAppStoreRelease),
            testflight: nullable(latest["testflight"], "latest.testflight", parseTestFlightRelease),
        },
        testflight: nullable(value["testflight"], "testflight", parseTestFlightProgram),
    };
}

export function parseAppStoreRelease(value: Record<string, unknown>, path = "appstore"): AppStoreRelease {
    return {
        version: requiredString(value, "version", path),
        releasedAt: optionalString(value, "releasedAt", path),
        minimumOsVersion: optionalString(value, "minimumOsVersion", path),
        fileSizeBytes: optionalNumber(value, "fileSizeBytes", path),
        releaseNotes: optionalString(value, "releaseNotes", path),
    };
}

export function parseTestFlightRelease(value: Record<string, unknown>, path = "testflight"): TestFlightRelease {
    return {
        version: requiredString(value, "version", path),
        build: requiredString(value, "build", path),
        releasedAt: optionalString(value, "releasedAt", path),
        expiresAt: optionalString(value, "expiresAt", path),
        fileSizeBytes: optionalNumber(value, "fileSizeBytes", path),
        whatsNew: optionalString(value, "whatsNew", path),
    };
}

function parseTestFlightProgram(value: Record<string, unknown>, path: string): TestFlightProgram {
    const status = requiredString(value, "status", path);
    const known = TESTFLIGHT_AVAILABILITY.find((candidate) => candidate === status);
    if (known === undefined) throw new IosIndexValidationError(`${path}.status: unknown value "${status}"`);
    return { joinUrl: requiredString(value, "joinUrl", path), status: known, checkedAt: requiredString(value, "checkedAt", path) };
}

function nullable<T>(value: unknown, path: string, parse: (record: Record<string, unknown>, path: string) => T): T | null {
    if (value === null) return null;
    if (!isRecord(value)) throw new IosIndexValidationError(`${path} must be an object or null`);
    return parse(value, path);
}

function requiredString(record: Record<string, unknown>, key: string, path: string): string {
    const value = record[key];
    if (typeof value !== "string" || value === "") throw new IosIndexValidationError(`${path}.${key} must be a non-empty string`);
    return value;
}

function optionalString(record: Record<string, unknown>, key: string, path: string): string | null {
    const value = record[key];
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") throw new IosIndexValidationError(`${path}.${key} must be a string or null`);
    return value;
}

function optionalNumber(record: Record<string, unknown>, key: string, path: string): number | null {
    const value = record[key];
    if (value === null || value === undefined) return null;
    if (typeof value !== "number" || !Number.isFinite(value)) throw new IosIndexValidationError(`${path}.${key} must be a number or null`);
    return value;
}
