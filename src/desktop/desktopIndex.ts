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
} from "../shared/desktop.ts";
import type { TrackerEvent } from "../shared/events.ts";
import { compareVersions } from "../shared/ios.ts";

export interface DesktopIndexOptions {
    readonly fetchInstaller: (channel: DesktopChannel, platform: DesktopPlatform, arch: DesktopArch) => Promise<Omit<DesktopHostRelease, "firstSeenAt">>;
    readonly fetchWebBuild: (channel: DesktopChannel) => Promise<{ buildNumber: number; versionHash: string }>;
    readonly file: string;
    readonly logger: Logger;
    readonly now?: () => Date;
    readonly onNewRelease?: (event: Extract<TrackerEvent, { type: "desktop" | "web" }>) => void;
}

const TARGETS = DESKTOP_PLATFORMS.flatMap((platform) => DESKTOP_ARCHES[platform].map((arch) => [platform, arch] as const));

const EMPTY: DesktopIndex = { latest: { stable: emptyDesktopChannel(), ptb: emptyDesktopChannel(), canary: emptyDesktopChannel() } };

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
                const { version } = result.value;
                if (current !== null && compareVersions(version, current.version) < 0) return;
                if (current?.version === version) {
                    next[platform][arch] = { ...current, ...result.value };
                    return;
                }
                const release = { ...result.value, firstSeenAt: now };
                next[platform][arch] = release;
                logger.info(`desktop ${channel} ${platform} ${arch}: ${current?.version ?? "unknown"} -> ${version}`);
                events.push({ type: "desktop", channel, platform, arch, release, previousVersion: current?.version ?? null });
            });

            const index = { web: nextWeb, ...next } as DesktopChannelIndex;
            return { channel, index, events };
        }));

        const latest: Record<DesktopChannel, DesktopChannelIndex> = { ...previous.latest };
        for (const { channel, index } of results) latest[channel] = index;
        this.state = { latest };
        if (onNewRelease !== undefined) for (const event of results.flatMap((result) => result.events)) onNewRelease(event);
        if (JSON.stringify(this.state) !== JSON.stringify(previous)) await writeJsonAtomic(this.options.file, this.state);
    }

    start(intervalMs: number): () => void {
        return startPolling(() => this.refresh(), intervalMs, this.options.logger, "desktop index refresh");
    }
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
