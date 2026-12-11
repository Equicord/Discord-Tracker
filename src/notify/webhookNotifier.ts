import { createHmac, randomUUID } from "crypto";
import type { Logger } from "../logger.ts";
import type { TrackerEvent, TrackerNotification } from "../shared/events.ts";

export interface WebhookNotifierOptions {
    readonly urls: readonly string[];
    readonly secret: string;
    readonly logger: Logger;
    readonly timeoutMs?: number;
    readonly retryDelaysMs?: readonly number[];
    readonly fetch?: typeof fetch;
}

const DEFAULT_RETRY_DELAYS_MS = [5_000, 30_000, 120_000, 600_000];

export class WebhookNotifier {
    private readonly options: WebhookNotifierOptions;
    private readonly queues = new Map<string, Promise<void>>();

    constructor(options: WebhookNotifierOptions) {
        this.options = options;
    }

    notify(event: TrackerEvent): void {
        const notification: TrackerNotification = { id: randomUUID(), sentAt: new Date().toISOString(), event };
        for (const url of this.options.urls) {
            this.queues.set(url, (this.queues.get(url) ?? Promise.resolve()).then(() => this.deliver(url, notification)));
        }
    }

    async idle(): Promise<void> {
        await Promise.all(this.queues.values());
    }

    private async deliver(url: string, notification: TrackerNotification): Promise<void> {
        const { secret, logger, timeoutMs = 10_000, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS, fetch: fetchImpl = fetch } = this.options;
        const body = JSON.stringify(notification);
        const label = describe(notification.event);

        for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
            if (attempt > 0) await sleep(retryDelaysMs[attempt - 1] ?? 0);
            let outcome: string;
            try {
                const response = await fetchImpl(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-Tracker-Event": notification.event.type,
                        "X-Signature": `sha256=${signBody(body, secret)}`,
                    },
                    body,
                    signal: AbortSignal.timeout(timeoutMs),
                });
                await response.body?.cancel();
                if (response.ok) {
                    logger.info(`notified ${url}: ${label}`);
                    return;
                }
                outcome = `HTTP ${response.status}`;
                if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
                    logger.error(`${url} rejected ${label} (${outcome}); not retrying`);
                    return;
                }
            } catch (error) {
                outcome = error instanceof Error ? error.message : String(error);
            }
            const remaining = retryDelaysMs.length - attempt;
            logger.warn(`delivery of ${label} to ${url} failed (${outcome})${remaining > 0 ? `; ${remaining} retries left` : "; giving up"}`);
        }
    }
}

export function signBody(body: string, secret: string): string {
    return createHmac("sha256", secret).update(body).digest("hex");
}

function describe(event: TrackerEvent): string {
    switch (event.type) {
        case "android":
            return `android ${event.channel} ${event.release.versionCode}`;
        case "appstore":
            return `appstore ${event.release.version}`;
        case "testflight":
            return `testflight ${event.release.version} (${event.release.build})`;
        case "desktop":
            return `desktop ${event.channel} ${event.platform} ${event.arch} ${event.release.version}`;
        case "phoenix":
            return `phoenix ${event.channel} ${event.platform} ${event.arch} ${event.release.version}`;
        case "web":
            return `web ${event.channel} ${event.release.buildNumber}`;
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
