import type { IncomingMessage, RequestListener, ServerResponse } from "http";
import type { Logger } from "../logger.ts";
import { type AndroidIndex, toTrackerIndex } from "../shared/android.ts";
import type { CombinedIndex } from "../shared/combined.ts";
import type { DesktopIndex } from "../shared/desktop.ts";
import type { IosIndex } from "../shared/ios.ts";
import type { DownloadOutcome } from "../tracker/downloads.ts";
import { handleCors } from "./cors.ts";
import { sendError, sendJson, sendMethodNotAllowed, sendNotFound, sendRedirect } from "./responses.ts";

export interface TrackerHttpDeps {
    readonly androidIndex: () => AndroidIndex;
    readonly resolveDownload: (versionCode: string, split: string) => Promise<DownloadOutcome>;
    readonly redirectUrl: string | undefined;
    readonly iosIndex: () => IosIndex;
    readonly testFlightApps?: () => unknown;
    readonly desktopIndex: () => DesktopIndex;
    readonly logger: Logger;
}

const DOWNLOAD_ROUTE = /^\/(?:android|tracker)\/download\/([^/]+)\/([^/]+)$/;
const NAMESPACES = ["/android", "/ios", "/desktop", "/tracker"];

// Android and alias routes match upstream chi byte for byte, path params come from the raw undecoded path.
export function createTrackerHandler(deps: TrackerHttpDeps): RequestListener {
    return (req, res) => {
        handle(deps, req, res).catch((error: unknown) => {
            deps.logger.error(`unhandled error for ${req.method ?? "?"} ${req.url ?? "?"}: ${String(error)}`);
            if (!res.headersSent) sendError(res, 500, "internal server error");
            else res.destroy();
        });
    };
}

async function handle(deps: TrackerHttpDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (handleCors(req, res)) return;

    const path = rawPath(req.url ?? "/");
    const isGet = req.method === "GET";

    if (path === "/index") {
        const combined: CombinedIndex = { android: deps.androidIndex(), ios: deps.iosIndex(), desktop: deps.desktopIndex() };
        if (isGet) sendJson(res, combined);
        else sendMethodNotAllowed(req, res);
        return;
    }

    if (path === "/android/index") {
        if (isGet) sendJson(res, deps.androidIndex());
        else sendMethodNotAllowed(req, res);
        return;
    }

    if (path === "/tracker/index") {
        const index = toTrackerIndex(deps.androidIndex());
        if (!isGet) sendMethodNotAllowed(req, res);
        else if (index === undefined) sendError(res, 503, "index not ready");
        else sendJson(res, index);
        return;
    }

    if (path === "/ios/index") {
        if (isGet) sendJson(res, deps.iosIndex());
        else sendMethodNotAllowed(req, res);
        return;
    }

    if (path === "/desktop/index") {
        if (isGet) sendJson(res, deps.desktopIndex());
        else sendMethodNotAllowed(req, res);
        return;
    }

    if (path === "/ios/testflight/apps" && deps.testFlightApps !== undefined) {
        const apps = deps.testFlightApps();
        if (!isGet) sendMethodNotAllowed(req, res);
        else if (apps === undefined) sendError(res, 503, "testflight data not ready");
        else sendJson(res, apps, 2);
        return;
    }

    const download = DOWNLOAD_ROUTE.exec(path);
    if (download !== null) {
        if (!isGet) {
            sendMethodNotAllowed(req, res);
            return;
        }
        const [, versionCode = "", split = ""] = download;
        const outcome = await deps.resolveDownload(versionCode, split);
        if (outcome.ok) sendRedirect(req, res, outcome.url);
        else sendError(res, outcome.status, outcome.message);
        return;
    }

    const inNamespace = NAMESPACES.some((namespace) => path === namespace || path.startsWith(`${namespace}/`));
    if (inNamespace || deps.redirectUrl === undefined) sendNotFound(res);
    else sendRedirect(req, res, deps.redirectUrl);
}

function rawPath(url: string): string {
    const end = url.search(/[?#]/);
    return end === -1 ? url : url.slice(0, end);
}
