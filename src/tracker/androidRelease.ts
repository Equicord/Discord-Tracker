import type { AppDetails } from "../gplay/messages.ts";
import { type AndroidRelease, versionFromCode } from "../shared/android.ts";

export function androidReleaseFromDetails(details: AppDetails): AndroidRelease {
    const versionName = details.versionName ?? null;
    return {
        versionCode: details.versionCode,
        version: versionName?.split(" - ")[0]?.trim() || versionFromCode(details.versionCode),
        versionName,
        releasedAt: details.updatedOn === undefined ? null : parsePlayDate(details.updatedOn),
        fileSizeBytes: details.downloadSize !== undefined && details.downloadSize > 0 ? details.downloadSize : null,
        targetSdkVersion: details.targetSdkVersion ?? null,
        releaseNotes: details.recentChangesHtml === undefined ? null : htmlToText(details.recentChangesHtml) || null,
    };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function parsePlayDate(text: string): string | null {
    const match = /^(\d{1,2}) ([A-Za-z]{3,})\.? (\d{4})$/.exec(text.trim()) ?? /^([A-Za-z]{3,})\.? (\d{1,2}), (\d{4})$/.exec(text.trim());
    if (match === null) return null;
    const [, first = "", second = "", year = ""] = match;
    const [day, monthName] = /^\d/.test(first) ? [first, second] : [second, first];
    const month = MONTHS.indexOf(monthName.slice(0, 3).toLowerCase()) + 1;
    const dayNumber = Number(day);
    if (month === 0 || dayNumber < 1 || dayNumber > 31) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function htmlToText(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/p>\s*/gi, "\n")
        .replace(/<[^>]*>/g, "")
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity: string, name: string) => {
            if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
            if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
            return ENTITIES[name.toLowerCase()] ?? entity;
        })
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
