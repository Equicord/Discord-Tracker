import { readFile } from "fs/promises";
import { writeJsonAtomic } from "../files.ts";
import type { Logger } from "../logger.ts";
import { startPolling } from "../polling.ts";
import {
    DESKTOP_ARCHES,
    DESKTOP_CHANNELS,
    DESKTOP_PLATFORMS,
    type DesktopArch,
    type DesktopChannel,
    type DesktopChannelIndex,
    type DesktopHostRelease,
    type DesktopIndex,
    type DesktopPlatform,
    emptyDesktopChannel,
    parseDesktopIndex,
    PHOENIX_ARCHES,
    PHOENIX_CHANNELS,
    type PhoenixArch,
    type PhoenixChannel,
    type PhoenixIndex,
} from "../shared/desktop.ts";
import type { TrackerEvent } from "../shared/events.ts";
import { compareVersions } from "../shared/ios.ts";

export interface DesktopIndexOptions {
    readonly fetchInstaller: (channel: DesktopChannel, platform: DesktopPlatform, arch: DesktopArch) => Promise<Omit<DesktopHostRelease, "firstSeenAt">>;
    readonly fetchWebBuild: (channel: DesktopChannel) => Promise<{ buildNumber: number; versionHash: string }>;
    readonly fetchPhoenix: (channel: PhoenixChannel, platform: DesktopPlatform, arch: PhoenixArch) => Promise<{ version: string; url: string }>;
    readonly file: string;
    readonly logger: Logger;
    readonly now?: () => Date;
    readonly onNewRelease?: (event: Extract<TrackerEvent, { type: "desktop" | "web" | "phoenix" }>) => void;
}

const TARGETS = DESKTOP_PLATFORMS.flatMap((platform) => DESKTOP_ARCHES[platform].map((arch) => [platform, arch] as const));
// Only development publishes Linux arm64, the other channels return HTTP 500 for it.
const PHOENIX_TARGETS = PHOENIX_CHANNELS.flatMap((channel) => DESKTOP_PLATFORMS.flatMap((platform) => PHOENIX_ARCHES
    .filter((arch) => channel === "development" || platform !== "linux" || arch !== "arm64")
    .map((arch) => [channel, platform, arch] as const)));

const EMPTY: DesktopIndex = {
    latest: { stable: emptyDesktopChannel(), ptb: emptyDesktopChannel(), canary: emptyDesktopChannel() },
    phoenix: Object.fromEntries(PHOENIX_CHANNELS.map((channel) => [
        channel,
        { win: { x64: null, arm64: null }, osx: { x64: null, arm64: null }, linux: { x64: null, arm64: null } },
    ])) as PhoenixIndex,
};

export class DesktopIndexTracker {
    private readonly options: DesktopIndexOptions;
    private state: DesktopIndex = EMPTY;

    constructor(options: DesktopIndexOptions) {
        this.options = options;
    }

    async load(): Promise<void> {
        let text: string;
        try {
            text = await readFile(this.options.file, "utf8");
        } catch {
            return;
        }
        try {
            this.state = parseDesktopIndex(JSON.parse(text));
        } catch {
            this.options.logger.warn(`ignoring unreadable desktop index file ${this.options.file}`);
        }
    }

    snapshot(): DesktopIndex {
        return this.state;
    }

    async refresh(): Promise<void> {
        const { logger, onNewRelease } = this.options;
        const previous = this.state;
        const now = (this.options.now?.() ?? new Date()).toISOString();
        const phoenixFetch = Promise.allSettled(PHOENIX_TARGETS.map(([channel, platform, arch]) => this.options.fetchPhoenix(channel, platform, arch)));

        const results = await Promise.all(DESKTOP_CHANNELS.map(async (channel) => {
            const events: Extract<TrackerEvent, { type: "desktop" | "web" }>[] = [];
            const before = previous.latest[channel];
            const [web, ...hosts] = await Promise.allSettled([
                this.options.fetchWebBuild(channel),
                ...TARGETS.map(([platform, arch]) => this.options.fetchInstaller(channel, platform, arch)),
            ]);

            let nextWeb = before.web;
            if (web.status === "rejected") logger.error(`failed to check the ${channel} web build: ${describe(web.reason)}`);
            else if (before.web === null || web.value.buildNumber > before.web.buildNumber) {
                nextWeb = { ...web.value, firstSeenAt: now };
                logger.info(`web ${channel}: ${before.web?.buildNumber ?? "unknown"} -> ${web.value.buildNumber}`);
                events.push({ type: "web", channel, release: nextWeb, previousBuildNumber: before.web?.buildNumber ?? null });
            }

            const next: Record<DesktopPlatform, Record<string, DesktopHostRelease | null>> = { win: { ...before.win }, osx: { ...before.osx }, linux: { ...before.linux } };
            TARGETS.forEach(([platform, arch], i) => {
                const result = hosts[i];
                const current = next[platform][arch] ?? null;
                if (result === undefined) return;
                if (result.status === "rejected") {
                    logger.error(`failed to check the ${channel} ${platform} ${arch} desktop build: ${describe(result.reason)}`);
                    return;
                }
                const release = advance(current, result.value, now);
                next[platform][arch] = release;
                if (release.version === current?.version) return;
                logger.info(`desktop ${channel} ${platform} ${arch}: ${current?.version ?? "unknown"} -> ${release.version}`);
                events.push({ type: "desktop", channel, platform, arch, release, previousVersion: current?.version ?? null });
            });

            const index = { web: nextWeb, ...next } as DesktopChannelIndex;
            return { channel, index, events };
        }));

        const latest: Record<DesktopChannel, DesktopChannelIndex> = { ...previous.latest };
        for (const { channel, index } of results) latest[channel] = index;

        const phoenixResults = await phoenixFetch;
        const phoenixEvents: Extract<TrackerEvent, { type: "phoenix" }>[] = [];
        const phoenix = Object.fromEntries(PHOENIX_CHANNELS.map((channel): [string, Record<DesktopPlatform, Record<string, DesktopHostRelease | null>>] => [channel, {
            win: { ...previous.phoenix[channel].win },
            osx: { ...previous.phoenix[channel].osx },
            linux: { ...previous.phoenix[channel].linux },
        }])) as Record<PhoenixChannel, Record<DesktopPlatform, Record<string, DesktopHostRelease | null>>>;
        PHOENIX_TARGETS.forEach(([channel, platform, arch], i) => {
            const result = phoenixResults[i];
            const current = phoenix[channel][platform][arch] ?? null;
            if (result === undefined) return;
            if (result.status === "rejected") {
                logger.error(`failed to check the phoenix ${channel} ${platform} ${arch} build: ${describe(result.reason)}`);
                return;
            }
            const release = advance(current, result.value, now);
            phoenix[channel][platform][arch] = release;
            if (release.version === current?.version) return;
            logger.info(`phoenix ${channel} ${platform} ${arch}: ${current?.version ?? "unknown"} -> ${release.version}`);
            phoenixEvents.push({ type: "phoenix", channel, platform, arch, release, previousVersion: current?.version ?? null });
        });

        this.state = { latest, phoenix: phoenix as PhoenixIndex };
        if (onNewRelease !== undefined) for (const event of [...results.flatMap((result) => result.events), ...phoenixEvents]) onNewRelease(event);
        if (JSON.stringify(this.state) !== JSON.stringify(previous)) await writeJsonAtomic(this.options.file, this.state);
    }

    start(intervalMs: number): () => void {
        return startPolling(() => this.refresh(), intervalMs, this.options.logger, "desktop index refresh");
    }
}

function advance(current: DesktopHostRelease | null, found: Omit<DesktopHostRelease, "firstSeenAt">, now: string): DesktopHostRelease {
    if (current === null) return { ...found, firstSeenAt: now };
    if (compareVersions(found.version, current.version) < 0) return current;
    return current.version === found.version ? { ...current, ...found } : { ...found, firstSeenAt: now };
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
