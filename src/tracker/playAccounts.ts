import { readFile } from "fs/promises";
import { join } from "path";
import { GooglePlayClient, type PlayCredentials, type PlaySession, type PlayTransport } from "../gplay/client.ts";
import type { AppDelivery, AppDetails } from "../gplay/messages.ts";
import { writeJsonAtomic } from "../files.ts";
import type { Logger } from "../logger.ts";
import { isRecord, type ReleaseChannel } from "../shared/tracker.ts";
import { type Architecture, DEVICE_FOR_ARCHITECTURE } from "./architectures.ts";

export interface PlayApi {
    getAppDetails(packageName: string): Promise<AppDetails>;
    purchase(packageName: string, versionCode: string): Promise<AppDelivery>;
}

export interface PlayAccountsOptions {
    readonly accounts: Readonly<Partial<Record<ReleaseChannel, PlayCredentials>>>;
    readonly transport: PlayTransport;
    readonly sessionDir: string;
    readonly logger: Logger;
}

export class PlayAccounts {
    private readonly options: PlayAccountsOptions;
    private readonly clients = new Map<string, Promise<PlayApi>>();

    constructor(options: PlayAccountsOptions) {
        this.options = options;
    }

    get channels(): ReleaseChannel[] {
        return (Object.keys(this.options.accounts) as ReleaseChannel[]).filter((channel) => this.options.accounts[channel]);
    }

    client(channel: ReleaseChannel, architecture: Architecture): Promise<PlayApi> {
        const key = `${channel}.${architecture}`;
        let client = this.clients.get(key);
        if (client === undefined) {
            client = this.createClient(channel, architecture);
            client.catch(() => this.clients.delete(key));
            this.clients.set(key, client);
        }
        return client;
    }

    private async createClient(channel: ReleaseChannel, architecture: Architecture): Promise<PlayApi> {
        const credentials = this.options.accounts[channel];
        if (credentials === undefined) throw new Error(`no google play account configured for the ${channel} channel`);

        const file = join(this.options.sessionDir, `session${titleCase(channel)}.${architecture}.json`);
        const options = {
            credentials,
            device: DEVICE_FOR_ARCHITECTURE[architecture],
            transport: this.options.transport,
            onSessionChange: (session: PlaySession) => saveSession(file, session),
        };

        const saved = await loadSession(file, this.options.logger);
        if (saved !== undefined && saved.email === credentials.email) {
            return GooglePlayClient.restore(options, saved);
        }

        this.options.logger.info(`logging in ${channel} account for ${architecture}`);
        const client = await GooglePlayClient.login(options);
        await saveSession(file, client.currentSession);
        return client;
    }
}

const SESSION_KEYS = ["email", "authToken", "gsfId", "deviceCheckinConsistencyToken", "deviceConfigToken", "dfeCookie"] as const;

export function parseSession(value: unknown): PlaySession | undefined {
    if (!isRecord(value)) return undefined;
    const session: Partial<Record<(typeof SESSION_KEYS)[number], string>> = {};
    for (const key of SESSION_KEYS) {
        const field = value[key];
        if (typeof field !== "string") return undefined;
        session[key] = field;
    }
    const { email, authToken, gsfId, deviceCheckinConsistencyToken, deviceConfigToken, dfeCookie } = session;
    if (email === undefined || authToken === undefined || gsfId === undefined || gsfId === "") return undefined;
    return {
        email,
        authToken,
        gsfId,
        deviceCheckinConsistencyToken: deviceCheckinConsistencyToken ?? "",
        deviceConfigToken: deviceConfigToken ?? "",
        dfeCookie: dfeCookie ?? "",
    };
}

async function loadSession(file: string, logger: Logger): Promise<PlaySession | undefined> {
    let text: string;
    try {
        text = await readFile(file, "utf8");
    } catch {
        return undefined;
    }
    try {
        const session = parseSession(JSON.parse(text));
        if (session === undefined) logger.warn(`ignoring malformed session file ${file}`);
        return session;
    } catch {
        logger.warn(`ignoring unreadable session file ${file}`);
        return undefined;
    }
}

async function saveSession(file: string, session: PlaySession): Promise<void> {
    await writeJsonAtomic(file, session);
}

function titleCase(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
}
