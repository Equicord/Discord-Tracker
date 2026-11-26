import { type AndroidIndex, parseAndroidIndex } from "./android.ts";
import { type DesktopIndex, parseDesktopIndex } from "./desktop.ts";
import { IosIndexValidationError, type IosIndex, parseIosIndex } from "./ios.ts";
import { isRecord } from "./tracker.ts";

export interface CombinedIndex {
    readonly android: AndroidIndex;
    readonly ios: IosIndex;
    readonly desktop: DesktopIndex;
}

export function parseCombinedIndex(value: unknown): CombinedIndex {
    if (!isRecord(value)) throw new IosIndexValidationError("expected an object with `android`, `ios` and `desktop`");
    return {
        android: parseAndroidIndex(value["android"]),
        ios: parseIosIndex(value["ios"]),
        desktop: parseDesktopIndex(value["desktop"]),
    };
}
