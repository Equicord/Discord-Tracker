import type { IncomingMessage, ServerResponse } from "http";

// Mirrors go-chi/cors defaults with AllowedOrigins ["*"], as upstream does.
const ALLOWED_METHODS = new Set(["GET", "POST", "HEAD"]);
const ALLOWED_HEADERS = new Set(["Origin", "Accept", "Content-Type"]);

export function handleCors(req: IncomingMessage, res: ServerResponse): boolean {
    const origin = req.headers.origin ?? "";
    const requestMethod = header(req, "access-control-request-method");

    if (req.method === "OPTIONS" && requestMethod !== "") {
        res.appendHeader("Vary", "Origin");
        res.appendHeader("Vary", "Access-Control-Request-Method");
        res.appendHeader("Vary", "Access-Control-Request-Headers");
        const requestHeaders = parseHeaderList(header(req, "access-control-request-headers"));
        if (origin !== "" && isMethodAllowed(requestMethod) && requestHeaders.every((name) => ALLOWED_HEADERS.has(name))) {
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Access-Control-Allow-Methods", requestMethod.toUpperCase());
            if (requestHeaders.length > 0) res.setHeader("Access-Control-Allow-Headers", requestHeaders.join(", "));
        }
        res.writeHead(200, { "Content-Length": "0" }).end();
        return true;
    }

    res.appendHeader("Vary", "Origin");
    if (origin !== "" && isMethodAllowed(req.method ?? "")) res.setHeader("Access-Control-Allow-Origin", "*");
    return false;
}

function isMethodAllowed(method: string): boolean {
    const upper = method.toUpperCase();
    return upper === "OPTIONS" || ALLOWED_METHODS.has(upper);
}

function header(req: IncomingMessage, name: string): string {
    const value = req.headers[name];
    return (Array.isArray(value) ? value.join(",") : value) ?? "";
}

export function parseHeaderList(value: string): string[] {
    return value
        .split(/[ ,]+/)
        .filter((name) => name !== "")
        .map(canonicalHeaderKey);
}

export function canonicalHeaderKey(name: string): string {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) return name;
    return name.toLowerCase().replace(/(^|-)([a-z])/g, (_match, dash: string, letter: string) => dash + letter.toUpperCase());
}
