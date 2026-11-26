import { readFile } from "fs/promises";
import { writeJsonAtomic } from "../files.ts";
import type { Logger } from "../logger.ts";
import { startPolling } from "../polling.ts";
import { type AndroidIndex, type AndroidRelease, parseAndroidRelease, toTrackerIndex, versionFromCode } from "../shared/android.ts";
import { isRecord, RELEASE_CHANNELS, type ReleaseChannel, type TrackerIndex } from "../shared/tracker.ts";

export interface VersionIndexOptions {
    readonly channels: readonly ReleaseChannel[];
    readonly fetchLatest: (channel: ReleaseChannel) => Promise<AndroidRelease>;
    readonly file: string;
    readonly logger: Logger;
    readonly onNewVersion?: (channel: ReleaseChannel, release: AndroidRelease, previous: number | undefined) => void;
}

const EMPTY: AndroidIndex = { latest: { alpha: null, beta: null, stable: null } };

export class VersionIndex {
    private readonly options: VersionIndexOptions;
    private index: AndroidIndex = EMPTY;

    constructor(options: VersionIndexOptions) {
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
            this.index = parseStoredIndex(JSON.parse(text));
        } catch {
            this.options.logger.warn(`ignoring unreadable index file ${this.options.file}`);
        }
    }

    snapshot(): AndroidIndex {
        return this.index;
    }

    trackerIndex(): TrackerIndex | undefined {
        return toTrackerIndex(this.index);
    }

    async refresh(): Promise<void> {
        const previousIndex = this.index;
        for (const channel of this.options.channels) {
            let release: AndroidRelease;
            try {
                release = await this.options.fetchLatest(channel);
            } catch (error) {
                this.options.logger.error(`failed to check ${channel} channel: ${error instanceof Error ? error.message : String(error)}`);
                continue;
            }

            const previous = this.index.latest[channel]?.versionCode;
            if (previous !== undefined && release.versionCode < previous) continue;

            this.index = { latest: { ...this.index.latest, [channel]: release } };
            if (previous === undefined || release.versionCode > previous) {
                this.options.logger.info(`${channel}: ${previous ?? "unknown"} -> ${release.versionCode}`);
                this.options.onNewVersion?.(channel, release, previous);
            }
        }

        if (JSON.stringify(this.index) !== JSON.stringify(previousIndex)) await writeJsonAtomic(this.options.file, this.index);
    }

    start(intervalMs: number): () => void {
        return startPolling(() => this.refresh(), intervalMs, this.options.logger, "index refresh");
    }
}

export function parseStoredIndex(value: unknown): AndroidIndex {
    const latest = isRecord(value) ? value["latest"] : undefined;
    if (!isRecord(latest)) throw new Error("expected { latest: { ... } }");
    const result: Record<ReleaseChannel, AndroidRelease | null> = { alpha: null, beta: null, stable: null };
    for (const channel of RELEASE_CHANNELS) {
        const entry = latest[channel];
        if (entry === undefined || entry === null) continue;
        if (typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0) {
            result[channel] = {
                versionCode: entry,
                version: versionFromCode(entry),
                versionName: null,
                releasedAt: null,
                fileSizeBytes: null,
                targetSdkVersion: null,
                releaseNotes: null,
            };
        } else if (isRecord(entry)) {
            result[channel] = parseAndroidRelease(entry, `latest.${channel}`);
        } else {
            throw new Error(`latest.${channel} is malformed`);
        }
    }
    return { latest: result };
}
