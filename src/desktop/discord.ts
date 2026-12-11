import { type DesktopArch, type DesktopChannel, type DesktopHostRelease, type DesktopPlatform, LINUX_FORMATS, type LinuxFormat, type PhoenixArch, type PhoenixChannel } from "../shared/desktop.ts";
import { isRecord } from "../shared/tracker.ts";

export const DEFAULT_DISCORD_API_URL = "https://discord.com/api";

export const PHOENIX_MANIFEST_URL = "https://updates.discord.com/distributions/phoenix/manifests/latest";

export const DISCORD_WEB_URLS: Readonly<Record<DesktopChannel, string>> = {
    stable: "https://discord.com/app",
    ptb: "https://ptb.discord.com/app",
    canary: "https://canary.discord.com/app",
};

export interface DiscordFetchOptions {
    readonly timeoutMs: number;
    readonly fetch?: typeof fetch;
}

export async function fetchInstaller(
    apiUrl: string,
    channel: DesktopChannel,
    platform: DesktopPlatform,
    arch: DesktopArch,
    options: DiscordFetchOptions,
): Promise<Omit<DesktopHostRelease, "firstSeenAt">> {
    const locations = await Promise.all((platform === "linux" ? LINUX_FORMATS : [null]).map(async (format) => {
        const url = new URL(`${apiUrl.replace(/\/+$/, "")}/downloads/distributions/app/installers/latest`);
        url.searchParams.set("channel", channel);
        url.searchParams.set("platform", platform);
        // Intel and Apple Silicon both redirect to the universal build.
        url.searchParams.set("arch", arch === "universal" ? "arm64" : arch);
        if (format !== null) url.searchParams.set("format", format);

        const response = await (options.fetch ?? fetch)(url, { redirect: "manual", signal: AbortSignal.timeout(options.timeoutMs) });
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (response.status < 300 || response.status >= 400 || location === null) {
            throw new Error(`Discord installer lookup for ${channel} ${platform} ${arch}${format === null ? "" : ` ${format}`} responded HTTP ${response.status}`);
        }
        return location;
    }));
    const release = parseInstallerUrl(locations[0] ?? "");
    if (platform !== "linux") return release;
    return { ...release, formats: Object.fromEntries(LINUX_FORMATS.map((format, i) => [format, locations[i] ?? ""])) as Record<LinuxFormat, string> };
}

export async function fetchPhoenix(channel: PhoenixChannel, platform: DesktopPlatform, arch: PhoenixArch, options: DiscordFetchOptions): Promise<{ version: string; url: string }> {
    const url = new URL(PHOENIX_MANIFEST_URL);
    url.searchParams.set("channel", channel);
    url.searchParams.set("platform", platform);
    url.searchParams.set("arch", arch);

    const response = await (options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(options.timeoutMs) });
    if (!response.ok) throw new Error(`Phoenix manifest for ${channel} ${platform} ${arch} responded HTTP ${response.status}`);
    const full: unknown = ((await response.json()) as { full?: unknown }).full;
    if (!isRecord(full) || !Array.isArray(full["host_version"]) || typeof full["url"] !== "string") {
        throw new Error(`Phoenix manifest for ${channel} ${platform} ${arch} has no full.host_version or full.url`);
    }
    return { version: full["host_version"].join("."), url: full["url"] };
}

export function parseInstallerUrl(location: string): { version: string; url: string } {
    const version = /\/(\d+(?:\.\d+)+)\/[^/]+$/.exec(new URL(location).pathname)?.[1];
    if (version === undefined) throw new Error(`no version in Discord installer URL ${location}`);
    return { version, url: location };
}

export async function fetchWebBuild(pageUrl: string, options: DiscordFetchOptions): Promise<{ buildNumber: number; versionHash: string }> {
    const response = await (options.fetch ?? fetch)(pageUrl, { signal: AbortSignal.timeout(options.timeoutMs) });
    if (!response.ok) throw new Error(`${pageUrl} responded HTTP ${response.status}`);
    return parseGlobalEnv(await response.text());
}

export function parseGlobalEnv(html: string): { buildNumber: number; versionHash: string } {
    const start = html.indexOf("window.GLOBAL_ENV");
    if (start === -1) throw new Error("no GLOBAL_ENV in the Discord app page");
    const env = html.slice(start, html.indexOf("</script>", start));
    const buildNumber = Number(/"BUILD_NUMBER"\s*:\s*"?(\d+)"?/.exec(env)?.[1]);
    const versionHash = /"VERSION_HASH"\s*:\s*"([0-9a-f]+)"/.exec(env)?.[1];
    if (!Number.isSafeInteger(buildNumber) || buildNumber <= 0 || versionHash === undefined) {
        throw new Error("GLOBAL_ENV has no BUILD_NUMBER or VERSION_HASH");
    }
    return { buildNumber, versionHash };
}
