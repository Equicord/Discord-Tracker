// Error messages reaching API consumers match gplayapi-go verbatim.
import { postAuth } from "./authRequest.ts";
import type { DeviceProfile } from "./devices.ts";
import {
    type AppDelivery,
    type AppDetails,
    type CheckinResult,
    decodeCheckinResponse,
    decodePayload,
    encodeCheckinRequest,
    encodeUploadDeviceConfigRequest,
    readAppDelivery,
    readAppDetails,
    readToc,
    readUploadDeviceConfigToken,
} from "./messages.ts";
import { ProtoDecodeError, type ProtoMessage } from "./protobuf.ts";

export const DEFAULT_GOOGLE_PLAY_BASE_URL = "https://android.clients.google.com";

const GOOGLE_CERT_SIG = "38918a453d07199354f8b19af05ec6562ced5788";
const LOCALE = "en_GB";

const ENCODED_TARGETS =
    "CAESN/qigQYC2AMBFfUbyA7SM5Ij/CvfBoIDgxHqGP8R3xzIBvoQtBKFDZ4HAY4FrwSVMasHBO0O2Q8akgYRAQECAQO7AQEpKZ0CnwECAwRrAQYBr9PPAoK7sQMBAQMCBAkIDAgBAwEDBAICBAUZEgMEBAMLAQEBBQEBAcYBARYED+cBfS8CHQEKkAEMMxcBIQoUDwYHIjd3DQ4MFk0JWGYZEREYAQOLAYEBFDMIEYMBAgICAgICOxkCD18LGQKEAcgDBIQBAgGLARkYCy8oBTJlBCUocxQn0QUBDkkGxgNZQq0BZSbeAmIDgAEBOgGtAaMCDAOQAZ4BBIEBKUtQUYYBQscDDxPSARA1oAEHAWmnAsMB2wFyywGLAxol+wImlwOOA80CtwN26A0WjwJVbQEJPAH+BRDeAfkHK/ABASEBCSAaHQemAzkaRiu2Ad8BdXeiAwEBGBUBBN4LEIABK4gB2AFLfwECAdoENq0CkQGMBsIBiQEtiwGgA1zyAUQ4uwS8AwhsvgPyAcEDF27vApsBHaICGhl3GSKxAR8MC6cBAgItmQYG9QIeywLvAeYBDArLAh8HASI4ELICDVmVBgsY/gHWARtcAsMBpALiAdsBA7QBpAJmIArpByn0AyAKBwHTARIHAX8D+AMBcRIBBbEDmwUBMacCHAciNp0BAQF0OgQLJDuSAh54kwFSP0eeAQQ4M5EBQgMEmwFXywFo0gFyWwMcapQBBugBPUW2AVgBKmy3AR6PAbMBGQxrUJECvQR+8gFoWDsYgQNwRSczBRXQAgtRswEW0ALMAREYAUEBIG6yATYCRE8OxgER8gMBvQEDRkwLc8MBTwHZAUOnAXiiBakDIbYBNNcCIUmuArIBSakBrgFHKs0EgwV/G3AD0wE6LgECtQJ4xQFwFbUCjQPkBS6vAQqEAUZF3QIM9wEhCoYCQhXsBCyZArQDugIziALWAdIBlQHwBdUErQE6qQaSA4EEIvYBHir9AQVLmgMCApsCKAwHuwgrENsBAjNYswEVmgIt7QJnN4wDEnta+wGfAcUBxgEtEFXQAQWdAUAeBcwBAQM7rAEJATJ0LENrdh73A6UBhAE+qwEeASxLZUMhDREuH0CGARbd7K0GlQo";
const PHENOTYPE =
    "H4sIAAAAAAAAAB3OO3KjMAAA0KRNuWXukBkBQkAJ2MhgAZb5u2GCwQZbCH_EJ77QHmgvtDtbv-Z9_H63zXXU0NVPB1odlyGy7751Q3CitlPDvFd8lxhz3tpNmz7P92CFw73zdHU2Ie0Ad2kmR8lxhiErTFLt3RPGfJQHSDy7Clw10bg8kqf2owLokN4SecJTLoSwBnzQSd652_MOf2d1vKBNVedzg4ciPoLz2mQ8efGAgYeLou-l-PXn_7Sna1MfhHuySxt-4esulEDp8Sbq54CPPKjpANW-lkU2IZ0F92LBI-ukCKSptqeq1eXU96LD9nZfhKHdtjSWwJqUm_2r6pMHOxk01saVanmNopjX3YxQafC4iC6T55aRbC8nTI98AF_kItIQAJb5EQxnKTO7TZDWnr01HVPxelb9A2OWX6poidMWl16K54kcu_jhXw-JSBQkVcD_fPsLSZu6joIBAAA";

export const ERR_NIL_PAYLOAD = "got nil payload from google play";
export const ERR_MISSING_APP_DELIVERY_DATA = "buy response is missing AppDeliveryData";

export class GooglePlayError extends Error {
    override readonly name = "GooglePlayError";
}

export interface PlaySession {
    readonly email: string;
    readonly authToken: string;
    readonly gsfId: string;
    readonly deviceCheckinConsistencyToken: string;
    readonly deviceConfigToken: string;
    readonly dfeCookie: string;
}

export interface PlayTransport {
    readonly baseUrl: string;
    readonly timeoutMs: number;
    readonly fetch?: typeof fetch;
}

export interface PlayCredentials {
    readonly email: string;
    readonly aasToken: string;
}

export interface GooglePlayClientOptions {
    readonly credentials: PlayCredentials;
    readonly device: DeviceProfile;
    readonly transport: PlayTransport;
    readonly onSessionChange?: (session: PlaySession) => Promise<void>;
}

type FdfeMethod = "GET" | "POST";

export class GooglePlayClient {
    private session: PlaySession;
    private readonly options: GooglePlayClientOptions;

    private constructor(options: GooglePlayClientOptions, session: PlaySession) {
        this.options = options;
        this.session = session;
    }

    static restore(options: GooglePlayClientOptions, session: PlaySession): GooglePlayClient {
        return new GooglePlayClient(options, session);
    }

    static async login(options: GooglePlayClientOptions): Promise<GooglePlayClient> {
        const client = new GooglePlayClient(options, {
            email: options.credentials.email,
            authToken: "",
            gsfId: "",
            deviceCheckinConsistencyToken: "",
            deviceConfigToken: "",
            dfeCookie: "",
        });

        const checkin = await checkInDevice(options.device, options.transport);
        client.session = {
            ...client.session,
            gsfId: checkin.gsfId,
            deviceCheckinConsistencyToken: checkin.deviceCheckinConsistencyToken ?? "",
        };

        // Upstream uploads the device config before it has an OAuth token; Google accepts that.
        const uploadPayload = await client.fdfe("POST", "/uploadDeviceConfig", {}, encodeUploadDeviceConfigRequest(options.device));
        client.session = { ...client.session, deviceConfigToken: (uploadPayload && readUploadDeviceConfigToken(uploadPayload)) ?? "" };

        client.session = { ...client.session, authToken: await client.generateAuthToken() };
        await client.toc();
        return client;
    }

    get currentSession(): PlaySession {
        return this.session;
    }

    async getAppDetails(packageName: string): Promise<AppDetails> {
        const payload = await this.fdfe("GET", "/details", { doc: packageName });
        if (payload === undefined) throw new GooglePlayError(ERR_NIL_PAYLOAD);
        return readAppDetails(payload);
    }

    async purchase(packageName: string, versionCode: string): Promise<AppDelivery> {
        const query = { ot: "1", doc: packageName, vc: versionCode };
        // Upstream ignores the buy response entirely; it only primes the delivery endpoint.
        await this.fdfe("POST", "/purchase", query).catch(() => undefined);

        const payload = await this.fdfe("GET", "/delivery", query);
        if (payload === undefined) throw new GooglePlayError(ERR_NIL_PAYLOAD);
        const delivery = readAppDelivery(payload);
        if (delivery === undefined) throw new GooglePlayError(ERR_MISSING_APP_DELIVERY_DATA);
        return delivery;
    }

    private async generateAuthToken(): Promise<string> {
        const { email, aasToken } = this.options.credentials;
        const { build } = this.options.device;
        const params: Record<string, string> = {
            sdk_version: String(build.sdkVersion),
            email,
            google_play_services_version: String(build.googleServices),
            device_country: "us",
            lang: "en-gb",
            callerSig: GOOGLE_CERT_SIG,
            client_sig: GOOGLE_CERT_SIG,
            callerPkg: "com.google.android.gms",
            Token: aasToken,
            oauth2_foreground: "1",
            token_request_options: "CAA4AVAB",
            check_email: "1",
            system_partition: "1",
            app: "com.google.android.gms",
            service: "oauth2:https://www.googleapis.com/auth/googleplay",
        };
        if (this.session.gsfId !== "") params["androidId"] = this.session.gsfId;

        const { fields } = await sendAuth(this.options.transport, params, this.authHeaders());
        const token = fields.get("Auth");
        if (token === undefined || token === "") {
            const reason = fields.get("Error");
            throw new GooglePlayError(
                `authentication failed: could not generate oauth token${reason === undefined ? "" : ` (${reason})`}`,
            );
        }
        return token;
    }

    private async toc(): Promise<void> {
        const payload = await this.fdfe("GET", "/toc", {});
        if (payload === undefined) return;
        const toc = readToc(payload);
        if (toc.tosContent !== undefined && toc.tosToken !== undefined) {
            await this.fdfe("POST", "/acceptTos", { toscme: "false", tost: toc.tosToken });
        }
        if (toc.cookie !== undefined) this.session = { ...this.session, dfeCookie: toc.cookie };
    }

    private async fdfe(method: FdfeMethod, path: string, query: Record<string, string>, body?: Uint8Array): Promise<ProtoMessage | undefined> {
        const attempt = async () => this.request(method, `/fdfe${path}`, query, this.fdfeHeaders(), body);

        let response = await attempt();
        if (response.status === 401) {
            await response.body?.cancel();
            this.session = { ...this.session, authToken: await this.generateAuthToken() };
            await this.options.onSessionChange?.(this.session);
            response = await attempt();
            if (response.status === 401) throw new GooglePlayError("unauthorized, gp token expired");
        }

        const bytes = new Uint8Array(await response.arrayBuffer());
        try {
            return decodePayload(bytes);
        } catch (error) {
            if (error instanceof ProtoDecodeError && !response.ok) {
                throw new GooglePlayError(`google play responded with HTTP ${response.status}`);
            }
            throw error;
        }
    }

    private async request(
        method: FdfeMethod,
        path: string,
        query: Record<string, string>,
        headers: Record<string, string>,
        body?: Uint8Array,
    ): Promise<Response> {
        const { timeoutMs, fetch: fetchImpl = fetch } = this.options.transport;
        const url = playUrl(this.options.transport, path, query);
        try {
            return await fetchImpl(url, {
                method,
                headers,
                ...(body === undefined ? {} : { body }),
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new GooglePlayError(`request to google play failed: ${reason}`);
        }
    }

    private authHeaders(): Record<string, string> {
        return authHeaders(this.options.device, this.session.gsfId);
    }

    private fdfeHeaders(): Record<string, string> {
        const { session } = this;
        const headers: Record<string, string> = {
            Authorization: `Bearer ${session.authToken}`,
            "User-Agent": finskyUserAgent(this.options.device),
            "X-DFE-Device-Id": session.gsfId,
            "Accept-Language": "en-GB",
            "X-DFE-Encoded-Targets": ENCODED_TARGETS,
            "X-DFE-Phenotype": PHENOTYPE,
            "X-DFE-Client-Id": "am-android-google",
            "X-DFE-Network-Type": "4",
            "X-DFE-Content-Filters": "",
            "X-Limit-Ad-Tracking-Enabled": "false",
            "X-Ad-Id": "LawadaMera",
            "X-DFE-UserLanguages": LOCALE,
            "X-DFE-Request-Params": "timeoutMs=4000",
        };
        if (session.deviceCheckinConsistencyToken !== "") {
            headers["X-DFE-Device-Checkin-Consistency-Token"] = session.deviceCheckinConsistencyToken;
        }
        if (session.deviceConfigToken !== "") headers["X-DFE-Device-Config-Token"] = session.deviceConfigToken;
        if (session.dfeCookie !== "") headers["X-DFE-Cookie"] = session.dfeCookie;
        if (this.options.device.simOperator !== "") headers["X-DFE-MCCMNC"] = this.options.device.simOperator;
        return headers;
    }
}

export function finskyUserAgent(device: DeviceProfile): string {
    const { build } = device;
    const params = [
        "api=3",
        "versionCode=81582300",
        "sdk=28",
        `device=${build.device}`,
        `hardware=${build.device}`,
        `product=${build.product}`,
        `platformVersionRelease=${build.versionRelease}`,
        `model=${build.model}`,
        `buildId=${build.id}`,
        "isWideScreen=0",
        `supportedAbis=${device.platforms.join(";")}`,
    ];
    return `Android-Finsky/15.8.23-all [0] [PR] 259261889 (${params.join(",")})`;
}

export async function checkInDevice(device: DeviceProfile, transport: PlayTransport): Promise<CheckinResult> {
    const { timeoutMs, fetch: fetchImpl = fetch } = transport;
    let response: Response;
    try {
        response = await fetchImpl(playUrl(transport, "/checkin", {}), {
            method: "POST",
            headers: { ...authHeaders(device, ""), "Content-Type": "application/x-protobuffer" },
            body: encodeCheckinRequest(device, Math.floor(Date.now() / 1000)),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        throw new GooglePlayError(`request to google play failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) throw new GooglePlayError(`device check-in failed with HTTP ${response.status}`);
    return decodeCheckinResponse(new Uint8Array(await response.arrayBuffer()));
}

export interface OAuthCookieExchange {
    readonly email: string;
    readonly oauthToken: string;
    readonly gsfId: string;
    readonly transport: PlayTransport;
}

export async function exchangeOAuthCookie({ email, oauthToken, gsfId, transport }: OAuthCookieExchange): Promise<string> {
    const form = new URLSearchParams({
        accountType: "HOSTED_OR_GOOGLE",
        Email: email,
        has_permission: "1",
        add_account: "1",
        ACCESS_TOKEN: "1",
        Token: oauthToken,
        service: "ac2dm",
        source: "android",
        androidId: gsfId,
        device_country: "us",
        operatorCountry: "us",
        lang: "en",
        sdk_version: "17",
        google_play_services_version: "240913000",
        client_sig: GOOGLE_CERT_SIG,
        callerSig: GOOGLE_CERT_SIG,
        droidguard_results: "dummy123",
    });
    const { fields } = await sendAuth(transport, {}, { "User-Agent": "GoogleAuth/1.4" }, form);
    const token = fields.get("Token");
    if (token?.startsWith("aas_et/") !== true) {
        const reason = fields.get("Error");
        throw new GooglePlayError(`token exchange failed${reason === undefined ? "" : ` (${reason})`}`);
    }
    return token;
}

async function sendAuth(transport: PlayTransport, query: Record<string, string>, headers: Record<string, string>, form?: URLSearchParams) {
    try {
        return await postAuth(playUrl(transport, "/auth", query), headers, transport.timeoutMs, form);
    } catch (error) {
        throw new GooglePlayError(`request to google play failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}

function playUrl(transport: PlayTransport, path: string, query: Record<string, string>): URL {
    const url = new URL(`${transport.baseUrl.replace(/\/+$/, "")}${path}`);
    // Go's url.Values.Encode sorts keys; keep the same ordering for parity.
    for (const key of Object.keys(query).sort()) url.searchParams.set(key, query[key] ?? "");
    return url;
}

function authHeaders(device: DeviceProfile, gsfId: string): Record<string, string> {
    const headers: Record<string, string> = {
        app: "com.google.android.gms",
        "User-Agent": `GoogleAuth/1.4 ${device.build.device} ${device.build.id}`,
    };
    if (gsfId !== "") headers["device"] = gsfId;
    return headers;
}
