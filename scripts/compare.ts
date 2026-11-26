import { request } from "http";
import { request as httpsRequest } from "https";

interface Scenario {
    readonly method: string;
    readonly path: string;
    readonly headers?: Record<string, string>;
    readonly playData?: boolean;
}

const origin = { Origin: "https://example.com" };
const preflight = (method: string, headers?: string): Record<string, string> => ({
    ...origin,
    "Access-Control-Request-Method": method,
    ...(headers === undefined ? {} : { "Access-Control-Request-Headers": headers }),
});

const scenarios: Scenario[] = [
    { method: "GET", path: "/" },
    { method: "HEAD", path: "/" },
    { method: "POST", path: "/" },
    { method: "GET", path: "/api" },
    { method: "GET", path: "/TRACKER/INDEX" },
    { method: "GET", path: "/tracker" },
    { method: "GET", path: "/tracker/" },
    { method: "GET", path: "/tracker/latest" },
    { method: "POST", path: "/tracker/foo" },
    { method: "GET", path: "/tracker/index", playData: true },
    { method: "GET", path: "/tracker/index?x=1", playData: true },
    { method: "GET", path: "/tracker/index", headers: origin, playData: true },
    { method: "GET", path: "/tracker/index/" },
    { method: "GET", path: "/tracker//index" },
    { method: "HEAD", path: "/tracker/index" },
    { method: "POST", path: "/tracker/index" },
    { method: "POST", path: "/tracker/index", headers: origin },
    { method: "DELETE", path: "/tracker/index", headers: origin },
    { method: "OPTIONS", path: "/tracker/index" },
    { method: "OPTIONS", path: "/tracker/index", headers: origin },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("get") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("POST") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("HEAD") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("DELETE") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET", "accept,content-type") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET", "Content-Type,Accept") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET", "origin") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET", "x-requested-with") },
    { method: "OPTIONS", path: "/tracker/index", headers: preflight("GET", "content-type,x-foo") },
    { method: "OPTIONS", path: "/tracker/index", headers: { "Access-Control-Request-Method": "GET" } },
    { method: "OPTIONS", path: "/nonexistent", headers: preflight("GET") },
    { method: "GET", path: "/tracker/download/351011" },
    { method: "GET", path: "/tracker/download/351011/" },
    { method: "GET", path: "/tracker/download/351011/base/extra" },
    { method: "HEAD", path: "/tracker/download/351011/base" },
    { method: "POST", path: "/tracker/download/351011/base" },
    { method: "DELETE", path: "/tracker/download/1/base" },
    { method: "GET", path: "/tracker/download/abc/base", headers: origin },
    { method: "GET", path: "/tracker/download/351011.0/base" },
    { method: "GET", path: "/tracker/download/1e5/base" },
    { method: "GET", path: "/tracker/download/99999999999999999999/base" },
    { method: "GET", path: "/tracker/download/%20351011/base" },
    { method: "GET", path: "/tracker/download/%2B351011/base" },
    { method: "GET", path: "/tracker/download/0/base" },
    { method: "GET", path: "/tracker/download/-1/base" },
    { method: "GET", path: "/tracker/download/-0/base" },
    { method: "GET", path: "/tracker/download/1/base" },
    { method: "GET", path: "/tracker/download/100/base" },
    { method: "GET", path: "/tracker/download/124204/base" },
    { method: "GET", path: "/tracker/download/351311/base" },
    { method: "GET", path: "/tracker/download/351911/base" },
    { method: "GET", path: "/tracker/download/999999/base" },
    { method: "GET", path: "/tracker/download/2147483647/base" },
    { method: "GET", path: "/tracker/download/351011/base", playData: true },
    { method: "GET", path: "/tracker/download/+351011/base", playData: true },
    { method: "GET", path: "/tracker/download/00000351011/base", playData: true },
    { method: "GET", path: "/tracker/download/351011/base.apk", playData: true },
    { method: "GET", path: "/tracker/download/351011/Base", playData: true },
    { method: "GET", path: "/tracker/download/351011/foo", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.en", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.de", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.ja", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.xxhdpi", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.hdpi", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.xhdpi", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.arm64_v8a", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.armeabi_v7a", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.x86_64", playData: true },
    { method: "GET", path: "/tracker/download/351011/config.x86", playData: true },
    { method: "GET", path: "/tracker/download/124205/base", playData: true },
    { method: "GET", path: "/tracker/download/353201/base", playData: true },
    { method: "GET", path: "/tracker/download/351010/base", playData: true },
    { method: "GET", path: "/tracker/download/126021/base", playData: true },
    { method: "GET", path: "/tracker/download/10000000001/base", playData: true },
];

interface Observed {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
}

const COMPARED_HEADERS = [
    "content-type",
    "content-length",
    "x-content-type-options",
    "access-control-allow-origin",
    "access-control-allow-methods",
    "access-control-allow-headers",
    "vary",
    "location",
];

function fetchRaw(base: string, scenario: Scenario): Promise<Observed> {
    const url = new URL(base);
    const send = url.protocol === "https:" ? httpsRequest : request;
    return new Promise((resolve, reject) => {
        const req = send(
            { host: url.hostname, port: url.port, method: scenario.method, path: scenario.path, headers: scenario.headers ?? {}, timeout: 30_000 },
            (res) => {
                const chunks: Buffer[] = [];
                res.on("data", (chunk: Buffer) => chunks.push(chunk));
                res.on("end", () => {
                    const headers: Record<string, string> = {};
                    for (const name of COMPARED_HEADERS) {
                        const value = res.headersDistinct[name];
                        if (value !== undefined) headers[name] = value.join(" | ");
                    }
                    resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString() });
                });
            },
        );
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", reject);
        req.end();
    });
}

// Play URLs carry per-request tokens.
function normalize(observed: Observed): Observed {
    const location = observed.headers["location"];
    if (location?.startsWith("https://play.googleapis.com/") !== true) return observed;
    const { origin: playOrigin, pathname } = new URL(location);
    const headers: Record<string, string> = { ...observed.headers, location: `${playOrigin}${pathname}?…` };
    delete headers["content-length"];
    return { ...observed, headers, body: observed.body === "" ? "" : "<a href=…>Found</a>." };
}

function describeDifference(a: Observed, b: Observed): string[] {
    const differences: string[] = [];
    if (a.status !== b.status) differences.push(`status ${a.status} != ${b.status}`);
    for (const name of new Set([...Object.keys(a.headers), ...Object.keys(b.headers)])) {
        if (a.headers[name] !== b.headers[name]) differences.push(`${name}: ${JSON.stringify(a.headers[name])} != ${JSON.stringify(b.headers[name])}`);
    }
    if (a.body !== b.body) differences.push(`body: ${JSON.stringify(a.body.slice(0, 80))} != ${JSON.stringify(b.body.slice(0, 80))}`);
    return differences;
}

const [baseA, baseB, flag] = process.argv.slice(2).filter((arg, index) => !(index === 0 && arg === "--"));
if (baseA === undefined || baseB === undefined) {
    console.error("usage: pnpm compare <base-url-a> <base-url-b> [--skip-play-data]");
    process.exit(2);
}
const skipPlayData = flag === "--skip-play-data";

let identical = 0;
let total = 0;
for (const scenario of scenarios) {
    if (skipPlayData && scenario.playData === true) continue;
    total++;
    const label = `${scenario.method} ${scenario.path}${scenario.headers ? ` ${JSON.stringify(scenario.headers)}` : ""}`;
    try {
        const [a, b] = await Promise.all([fetchRaw(baseA, scenario), fetchRaw(baseB, scenario)]);
        const differences = describeDifference(normalize(a), normalize(b));
        if (differences.length === 0) {
            identical++;
            console.log(`  same  ${a.status}  ${label}`);
        } else {
            console.log(`  DIFF       ${label}\n${differences.map((d) => `             ${d}`).join("\n")}`);
        }
    } catch (error) {
        console.log(`  ERROR      ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

console.log(`\n${identical}/${total} scenarios identical`);
process.exit(identical === total ? 0 : 1);
