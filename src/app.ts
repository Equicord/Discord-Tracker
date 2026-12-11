import { createServer, type Server } from "http";
import { join } from "path";
import type { Config } from "./config.ts";
import { DesktopIndexTracker } from "./desktop/desktopIndex.ts";
import { DISCORD_WEB_URLS, fetchInstaller, fetchPhoenix, fetchWebBuild } from "./desktop/discord.ts";
import { createTrackerHandler } from "./http/server.ts";
import { fetchAppStoreRelease } from "./ios/appStore.ts";
import { IosIndexTracker } from "./ios/iosIndex.ts";
import { fetchTestFlightApps, fetchTestFlightAvailability } from "./ios/testFlight.ts";
import type { Logger } from "./logger.ts";
import { WebhookNotifier } from "./notify/webhookNotifier.ts";
import { androidReleaseFromDetails } from "./tracker/androidRelease.ts";
import { DownloadResolver } from "./tracker/downloads.ts";
import { PlayAccounts } from "./tracker/playAccounts.ts";
import { VersionIndex } from "./tracker/versionIndex.ts";

export const DISCORD_PACKAGE = "com.discord";

export interface App {
    readonly server: Server;
    readonly index: VersionIndex;
    readonly downloads: DownloadResolver;
    readonly iosIndex: IosIndexTracker;
    readonly desktopIndex: DesktopIndexTracker;
    readonly notifier: WebhookNotifier | undefined;
    startPolling(): () => void;
}

export async function createApp(config: Config, logger: Logger): Promise<App> {
    const notifier = config.notify === undefined ? undefined : new WebhookNotifier({ ...config.notify, logger });

    const accounts = new PlayAccounts({
        accounts: config.accounts,
        transport: { baseUrl: config.googlePlayBaseUrl, timeoutMs: config.googlePlayTimeoutMs },
        sessionDir: join(config.dataDir, "sessions"),
        logger,
    });

    const { downloadAccounts } = config;
    const downloads = new DownloadResolver({
        minVersionCode: config.minVersionCode,
        allowNonReactNative: config.allowNonReactNative,
        successTtlMs: config.downloadCacheTtlMs,
        errorTtlMs: config.downloadErrorTtlMs,
        fetchDelivery: async (architecture, versionCode) => {
            if (downloadAccounts.length === 0) throw new Error("no google play account configured");
            let lastError: unknown;
            for (const channel of downloadAccounts) {
                try {
                    const client = await accounts.client(channel, architecture);
                    return await client.purchase(DISCORD_PACKAGE, versionCode);
                } catch (error) {
                    lastError = error;
                }
            }
            throw lastError;
        },
    });

    const index = new VersionIndex({
        channels: accounts.channels,
        file: join(config.dataDir, "index.json"),
        logger,
        fetchLatest: async (channel) => {
            const client = await accounts.client(channel, "arm64_v8a");
            return androidReleaseFromDetails(await client.getAppDetails(DISCORD_PACKAGE));
        },
        onNewVersion: (channel, release, previous) => {
            downloads.forgetFailures(release.versionCode);
            notifier?.notify({ type: "android", channel, release, previousVersionCode: previous ?? null });
        },
    });
    await index.load();

    const { ios } = config;
    const { session } = ios.testFlight;
    const testFlightApi = { baseUrl: ios.testFlight.apiBaseUrl, timeoutMs: ios.timeoutMs };
    const iosIndex = new IosIndexTracker({
        file: join(config.dataDir, "ios-index.json"),
        bundleId: ios.bundleId,
        logger,
        ...(notifier === undefined ? {} : { onNewRelease: (event: Parameters<WebhookNotifier["notify"]>[0]) => { notifier.notify(event); } }),
        ...(ios.appStore.enabled
            ? { fetchAppStore: () => fetchAppStoreRelease({ ...ios.appStore, bundleId: ios.bundleId, timeoutMs: ios.timeoutMs }) }
            : {}),
        ...(session === undefined ? {} : { fetchTestFlightApps: () => fetchTestFlightApps(session, testFlightApi) }),
        ...(ios.testFlight.joinUrl === undefined
            ? {}
            : { joinUrl: ios.testFlight.joinUrl, fetchAvailability: (url: string) => fetchTestFlightAvailability(url, ios.timeoutMs) }),
    });
    await iosIndex.load();

    const { desktop } = config;
    const desktopIndex = new DesktopIndexTracker({
        file: join(config.dataDir, "desktop-index.json"),
        logger,
        fetchInstaller: (channel, platform, arch) => fetchInstaller(desktop.apiUrl, channel, platform, arch, desktop),
        fetchWebBuild: (channel) => fetchWebBuild(DISCORD_WEB_URLS[channel], desktop),
        fetchPhoenix: (channel, platform, arch) => fetchPhoenix(channel, platform, arch, desktop),
        ...(notifier === undefined ? {} : { onNewRelease: (event: Parameters<WebhookNotifier["notify"]>[0]) => { notifier.notify(event); } }),
    });
    await desktopIndex.load();

    const server = createServer(
        createTrackerHandler({
            androidIndex: () => index.snapshot(),
            resolveDownload: (versionCode, split) => downloads.resolve(versionCode, split),
            redirectUrl: config.redirectUrl,
            iosIndex: () => iosIndex.snapshot(),
            ...(session === undefined ? {} : { testFlightApps: () => iosIndex.lastTestFlightApps() }),
            desktopIndex: () => desktopIndex.snapshot(),
            logger,
        }),
    );

    return {
        server,
        index,
        downloads,
        iosIndex,
        desktopIndex,
        notifier,
        startPolling: () => {
            const stopAndroid = index.start(config.pollIntervalMs);
            const stopIos = iosIndex.start(config.pollIntervalMs);
            const stopDesktop = desktop.enabled ? desktopIndex.start(config.pollIntervalMs) : undefined;
            return () => {
                stopAndroid();
                stopIos();
                stopDesktop?.();
            };
        },
    };
}
