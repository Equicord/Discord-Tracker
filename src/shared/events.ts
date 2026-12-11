import type { AndroidRelease } from "./android.ts";
import type { DesktopArch, DesktopChannel, DesktopHostRelease, DesktopPlatform, PhoenixArch, PhoenixChannel, WebBuild } from "./desktop.ts";
import type { AppStoreRelease, TestFlightProgram, TestFlightRelease } from "./ios.ts";
import type { ReleaseChannel } from "./tracker.ts";

export type TrackerEvent =
    | {
        readonly type: "android";
        readonly channel: ReleaseChannel;
        readonly release: AndroidRelease;
        readonly previousVersionCode: number | null;
    }
    | {
        readonly type: "appstore";
        readonly release: AppStoreRelease;
        readonly previousVersion: string | null;
    }
    | {
        readonly type: "testflight";
        readonly release: TestFlightRelease;
        readonly previousBuild: string | null;
        readonly program: TestFlightProgram | null;
    }
    | {
        readonly type: "desktop";
        readonly channel: DesktopChannel;
        readonly platform: DesktopPlatform;
        readonly arch: DesktopArch;
        readonly release: DesktopHostRelease;
        readonly previousVersion: string | null;
    }
    | {
        readonly type: "phoenix";
        readonly channel: PhoenixChannel;
        readonly platform: DesktopPlatform;
        readonly arch: PhoenixArch;
        readonly release: DesktopHostRelease;
        readonly previousVersion: string | null;
    }
    | {
        readonly type: "web";
        readonly channel: DesktopChannel;
        readonly release: WebBuild;
        readonly previousBuildNumber: number | null;
    };

export interface TrackerNotification {
    readonly id: string;
    readonly sentAt: string;
    readonly event: TrackerEvent;
}
