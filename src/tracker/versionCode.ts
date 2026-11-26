// First React Native alpha build.
export const DEFAULT_MIN_VERSION_CODE = 124205n;

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

// Matches Go's strconv.Atoi on 64-bit, like upstream.
export function parseVersionCode(raw: string): bigint | undefined {
    if (!/^[+-]?[0-9]+$/.test(raw)) return undefined;
    const value = BigInt(raw);
    return value < INT64_MIN || value > INT64_MAX ? undefined : value;
}

export function isDownloadableVersionCode(versionCode: bigint, minVersionCode: bigint): boolean {
    return versionCode >= minVersionCode && (versionCode / 100n) % 10n <= 2n;
}
