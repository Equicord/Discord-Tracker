import type { IncomingMessage, ServerResponse } from "http";

// Reproduces Go net/http byte-level output seen by upstream clients.

export function sendError(res: ServerResponse, status: number, message: string): void {
    const body = `${message}\n`;
    res.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": Buffer.byteLength(body),
    });
    res.end(body);
}

export function sendNotFound(res: ServerResponse): void {
    sendError(res, 404, "404 page not found");
}

export function sendMethodNotAllowed(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(405, emptyBodyHeaders(req)).end();
}

export function sendRedirect(req: IncomingMessage, res: ServerResponse, location: string): void {
    res.setHeader("Location", location);
    if (req.method === "GET" || req.method === "HEAD") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
    }
    const body = req.method === "GET" ? `<a href="${escapeHtml(location)}">Found</a>.\n\n` : "";
    res.writeHead(302, body === "" ? emptyBodyHeaders(req) : { "Content-Length": Buffer.byteLength(body) });
    res.end(body);
}

function emptyBodyHeaders(req: IncomingMessage): Record<string, string> {
    return req.method === "HEAD" ? {} : { "Content-Length": "0" };
}

export function sendJson(res: ServerResponse, value: unknown, indent?: number): void {
    const body = JSON.stringify(value, null, indent);
    res.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
    res.end(body);
}

export function escapeHtml(value: string): string {
    return value.replace(/[&'<>"]/g, (char) => {
        switch (char) {
            case "&":
                return "&amp;";
            case "'":
                return "&#39;";
            case "<":
                return "&lt;";
            case ">":
                return "&gt;";
            default:
                return "&#34;";
        }
    });
}
