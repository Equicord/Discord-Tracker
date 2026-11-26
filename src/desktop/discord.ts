import type { DesktopArch, DesktopChannel, DesktopPlatform } from "../shared/desktop.ts";

export const DEFAULT_DISCORD_API_URL = "https://discord.com/api";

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
): Promise<{ version: string; url: string }> {
    const url = new URL(`${apiUrl.replace(/\/+$/, "")}/downloads/distributions/app/installers/latest`);
    url.searchParams.set("channel", channel);
    url.searchParams.set("platform", platform);
    // Intel and Apple Silicon both redirect to the universal build.
    url.searchParams.set("arch", arch === "universal" ? "arm64" : arch);

    const response = await (options.fetch ?? fetch)(url, { redirect: "manual", signal: AbortSignal.timeout(options.timeoutMs) });
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || location === null) {
        throw new Error(`Discord installer lookup for ${channel} ${platform} ${arch} responded HTTP ${response.status}`);
    }
    return parseInstallerUrl(location);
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
