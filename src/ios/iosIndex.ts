import { readFile } from "fs/promises";
import { writeJsonAtomic } from "../files.ts";
import type { Logger } from "../logger.ts";
import { startPolling } from "../polling.ts";
import type { TrackerEvent } from "../shared/events.ts";
import { type AppStoreRelease, compareVersions, type IosIndex, parseIosIndex, type TestFlightAvailability } from "../shared/ios.ts";
import { isRecord } from "../shared/tracker.ts";
import { extractTestFlightRelease } from "./testFlight.ts";

export interface IosIndexOptions {
    readonly fetchAppStore?: () => Promise<AppStoreRelease>;
    readonly fetchTestFlightApps?: () => Promise<unknown>;
    readonly bundleId: string;
    readonly joinUrl?: string;
    readonly fetchAvailability?: (joinUrl: string) => Promise<TestFlightAvailability>;
    readonly file: string;
    readonly logger: Logger;
    readonly now?: () => Date;
    readonly onNewRelease?: (event: Extract<TrackerEvent, { type: "appstore" | "testflight" }>) => void;
}

const EMPTY: IosIndex = { latest: { appstore: null, testflight: null }, testflight: null };

export class IosIndexTracker {
    private readonly options: IosIndexOptions;
    private state: IosIndex = EMPTY;
    private testFlightApps: unknown;

    constructor(options: IosIndexOptions) {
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
            this.state = parseIosIndex(JSON.parse(text));
        } catch {
            this.options.logger.warn(`ignoring unreadable iOS index file ${this.options.file}`);
        }
    }

    snapshot(): IosIndex {
        return this.state;
    }

    lastTestFlightApps(): unknown {
        return this.testFlightApps;
    }

    async refresh(): Promise<void> {
        const { fetchAppStore, fetchTestFlightApps, joinUrl, fetchAvailability, logger } = this.options;
        const previous = this.state;
        let { appstore, testflight } = previous.latest;
        let program = previous.testflight;
        let appStoreChanged = false;
        let testFlightChanged = false;

        if (fetchAppStore !== undefined) {
            try {
                const release = await fetchAppStore();
                if (appstore === null || compareVersions(release.version, appstore.version) >= 0) {
                    if (appstore?.version !== release.version) {
                        logger.info(`appstore: ${appstore?.version ?? "unknown"} -> ${release.version}`);
                        appStoreChanged = true;
                    }
                    appstore = release;
                }
            } catch (error) {
                logger.error(`failed to check the App Store: ${describe(error)}`);
            }
        }

        if (fetchTestFlightApps !== undefined) {
            try {
                const response = await fetchTestFlightApps();
                if (!isRecord(response) || !Array.isArray(response["data"])) throw new Error("TestFlight apps response has no data array");
                const apps = { ...response, data: response["data"].filter((app) => isRecord(app) && app["bundleId"] === this.options.bundleId) };
                this.testFlightApps = apps;
                const release = extractTestFlightRelease(apps, this.options.bundleId);
                if (release === undefined) logger.warn("TestFlight account lists no build; is the Discord beta installed on it?");
                else if (testflight === null || compareVersions(release.build, testflight.build) >= 0) {
                    if (testflight?.build !== release.build) {
                        testFlightChanged = true;
                        logger.info(`testflight: ${testflight === null ? "unknown" : `${testflight.version} (${testflight.build})`} -> ${release.version} (${release.build})`);
                    }
                    testflight = release;
                }
            } catch (error) {
                logger.error(`failed to check TestFlight: ${describe(error)}`);
            }
        }

        if (joinUrl !== undefined && fetchAvailability !== undefined) {
            const status = await fetchAvailability(joinUrl);
            if (program?.status !== status) logger.info(`testflight join link: ${program?.status ?? "unknown"} -> ${status}`);
            program = { joinUrl, status, checkedAt: (this.options.now?.() ?? new Date()).toISOString() };
        }

        this.state = { latest: { appstore, testflight }, testflight: program };
        const { onNewRelease } = this.options;
        if (onNewRelease !== undefined) {
            if (appStoreChanged && appstore !== null) {
                onNewRelease({ type: "appstore", release: appstore, previousVersion: previous.latest.appstore?.version ?? null });
            }
            if (testFlightChanged && testflight !== null) {
                onNewRelease({ type: "testflight", release: testflight, previousBuild: previous.latest.testflight?.build ?? null, program });
            }
        }
        if (JSON.stringify(this.state) !== JSON.stringify(previous)) await writeJsonAtomic(this.options.file, this.state);
    }

    start(intervalMs: number): () => void {
        return startPolling(() => this.refresh(), intervalMs, this.options.logger, "iOS index refresh");
    }
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
