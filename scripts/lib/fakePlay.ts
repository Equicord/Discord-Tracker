import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { ProtoWriter } from "../../src/gplay/protobuf.ts";

export interface FakeAccount {
    readonly email: string;
    readonly aasToken: string;
    latestVersion: number;
}

export interface FakePlayOptions {
    readonly accounts: readonly FakeAccount[];
    readonly builds: readonly number[];
    readonly singleApkBuilds?: readonly number[];
    readonly requireTos?: boolean;
    readonly oauthCookies?: Readonly<Record<string, string>>;
}

export interface RecordedRequest {
    readonly method: string;
    readonly path: string;
    readonly query: URLSearchParams;
    readonly headers: IncomingMessage["headers"];
}

export interface FakePlay {
    readonly baseUrl: string;
    readonly requests: RecordedRequest[];
    expireTokens(): void;
    count(path: string): number;
    close(): Promise<void>;
}

export async function startFakePlay(options: FakePlayOptions): Promise<FakePlay> {
    const requests: RecordedRequest[] = [];
    const tokens = new Map<string, FakeAccount>();
    let tokenCounter = 0;
    let androidId = 0x3a1b2c3d4e5f6000n;

    const usedCookies = new Set<string>();

    const handle = (req: IncomingMessage, res: ServerResponse, body: string) => {
        const url = new URL(req.url ?? "/", "http://fake");
        requests.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, headers: req.headers });

        const send = (status: number, body: Uint8Array | string, contentType = "application/x-protobuf") => {
            res.writeHead(status, { "Content-Type": contentType }).end(body);
        };
        const wrapper = (build?: (payload: ProtoWriter) => void) => {
            const writer = new ProtoWriter();
            if (build !== undefined) writer.message(1, build);
            return writer.finish();
        };

        if (url.pathname === "/checkin" && req.method === "POST") {
            androidId += 1n;
            send(200, encodeCheckinResponse(androidId, `consistency-${androidId}`));
            return;
        }

        if (url.pathname === "/auth" && req.method === "POST") {
            const params = new URLSearchParams(url.searchParams);
            for (const [key, value] of new URLSearchParams(body)) params.set(key, value);

            if (params.get("ACCESS_TOKEN") === "1") {
                const cookie = params.get("Token") ?? "";
                const email = options.oauthCookies?.[cookie];
                const account = options.accounts.find((a) => a.email === email && a.email === params.get("Email"));
                if (account === undefined || usedCookies.has(cookie) || params.get("androidId") === null) {
                    send(403, "Error=BadAuthentication\n", "text/plain");
                    return;
                }
                usedCookies.add(cookie);
                send(200, `Token=${account.aasToken}\nEmail=${account.email}\nservices=android\n`, "text/plain");
                return;
            }

            const account = options.accounts.find((a) => a.email === params.get("email") && a.aasToken === params.get("Token"));
            if (account === undefined || params.get("androidId") === null) {
                send(403, "Error=BadAuthentication\n", "text/plain");
                return;
            }
            const token = `oauth-${++tokenCounter}`;
            tokens.set(token, account);
            send(200, `SID=x\nLSID=y\nAuth=${token}\nExpiry=0\n`, "text/plain");
            return;
        }

        if (!url.pathname.startsWith("/fdfe/")) {
            send(404, "not found", "text/plain");
            return;
        }

        const endpoint = url.pathname.slice("/fdfe/".length);
        if (endpoint === "uploadDeviceConfig") {
            send(200, wrapper((p) => p.message(28, (r) => r.string(1, "device-config-token"))));
            return;
        }

        const account = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
        if (account === undefined) {
            send(401, "");
            return;
        }

        const abi = /supportedAbis=([^;,)]+)/.exec(req.headers["user-agent"] ?? "")?.[1] ?? "arm64-v8a";
        const versionCode = Number(url.searchParams.get("vc"));
        switch (endpoint) {
            case "toc":
                send(200, wrapper((p) => p.message(6, (toc) => {
                    if (options.requireTos === true) toc.string(3, "terms").string(7, "tos-token");
                    toc.string(22, "dfe-cookie");
                })));
                return;
            case "acceptTos":
            case "purchase":
                send(200, wrapper((p) => p.message(4, () => undefined)));
                return;
            case "details":
                send(200, wrapper((p) => p.message(2, (details) => details.message(4, (item) => {
                    item.string(1, url.searchParams.get("doc") ?? "").string(5, "Discord").message(13, (doc) =>
                        doc.message(1, (app) => app
                            .varint(3, account.latestVersion)
                            .string(4, `${Math.floor(account.latestVersion / 1000)}.${account.latestVersion % 100} - Fake`)
                            .varint(9, 198571382)
                            .string(15, "Bug fixes<br>Faster &amp; smoother")
                            .string(16, "26 Oct 2026")
                            .varint(32, 36)),
                    );
                }))));
                return;
            case "delivery": {
                if (versionCode > 2 ** 31) {
                    send(200, wrapper());
                    return;
                }
                const isSplitBuild = options.builds.includes(versionCode);
                const isSingleApk = options.singleApkBuilds?.includes(versionCode) === true;
                send(200, wrapper((p) => p.message(21, (delivery) => {
                    delivery.varint(1, 1);
                    if (!isSplitBuild && !isSingleApk) return;
                    delivery.message(2, (data) => {
                        data.string(3, fakeDownloadUrl(versionCode, abi, "base"));
                        if (isSingleApk) return;
                        const density = abi === "armeabi-v7a" ? "config.hdpi" : "config.xxhdpi";
                        for (const split of ["config.en", "config.de", density, `config.${abi.replace("-v", "_v")}`]) {
                            data.message(15, (s) => s.string(1, split).string(5, fakeDownloadUrl(versionCode, abi, split)));
                        }
                    });
                })));
                return;
            }
            default:
                send(404, wrapper());
        }
    };

    const server: Server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => { handle(req, res, Buffer.concat(chunks).toString()); });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    return {
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        expireTokens: () => { tokens.clear(); },
        count: (path) => requests.filter((r) => r.path === path).length,
        close: () => new Promise((resolve, reject) => {
            server.closeAllConnections();
            server.close((error) => { if (error) reject(error); else resolve(); });
        }),
    };
}

export function fakeDownloadUrl(versionCode: number, abi: string, split: string): string {
    return `https://play.googleapis.com/download/by-token/download?token=${versionCode}-${abi}-${split}&cpn=fake`;
}

function encodeCheckinResponse(androidId: bigint, consistencyToken: string): Uint8Array {
    const fixed = new Uint8Array(8);
    new DataView(fixed.buffer).setBigUint64(0, androidId, true);
    const head = new ProtoWriter().bool(1, true).finish();
    const token = new ProtoWriter().string(12, consistencyToken).finish();
    return Uint8Array.from([...head, 0x39, ...fixed, ...token]);
}
