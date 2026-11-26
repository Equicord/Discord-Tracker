import { request as httpRequest, type IncomingMessage } from "http";
import { request as httpsRequest } from "https";

// Not fetch, which always sends ALPN: /auth rejects TLS handshakes unlike gpsoauth's.
const AUTH_CIPHERS = [
    "ECDHE+AESGCM",
    "ECDHE+CHACHA20",
    "DHE+AESGCM",
    "DHE+CHACHA20",
    "ECDH+AES",
    "DH+AES",
    "RSA+AESGCM",
    "RSA+AES",
    "!aNULL",
    "!eNULL",
    "!MD5",
    "!DSS",
].join(":");

export interface AuthResponse {
    readonly status: number;
    readonly fields: ReadonlyMap<string, string>;
}

export function postAuth(url: URL, headers: Record<string, string>, timeoutMs: number, form?: URLSearchParams): Promise<AuthResponse> {
    const body = form?.toString() ?? "";
    const options = {
        method: "POST",
        headers: {
            ...headers,
            "Accept-Encoding": "identity",
            "Content-Type": "application/x-www-form-urlencoded",
            "Content-Length": String(Buffer.byteLength(body)),
        },
        signal: AbortSignal.timeout(timeoutMs),
    };

    return new Promise((resolve, reject) => {
        const onResponse = (res: IncomingMessage) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
                resolve({ status: res.statusCode ?? 0, fields: parseKeyValueLines(Buffer.concat(chunks).toString("utf8")) });
            });
            res.on("error", reject);
        };
        const req = url.protocol === "https:"
            ? httpsRequest(url, { ...options, ciphers: AUTH_CIPHERS }, onResponse)
            : httpRequest(url, options, onResponse);
        req.on("error", reject);
        req.end(body);
    });
}

export function parseKeyValueLines(text: string): Map<string, string> {
    const fields = new Map<string, string>();
    for (const line of text.split("\n")) {
        const separator = line.indexOf("=");
        if (separator === -1) continue;
        fields.set(line.slice(0, separator), line.slice(separator + 1).replace(/\r$/, ""));
    }
    return fields;
}
