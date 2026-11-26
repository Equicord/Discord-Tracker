// Fields are written in ascending field-number order to match Go's proto.Marshal.
import type { DeviceProfile } from "./devices.ts";
import { ProtoDecodeError, ProtoMessage, ProtoWriter } from "./protobuf.ts";

const TOTAL_MEMORY_BYTES = 8589935000n;
const CPU_CORES = 8;

export function writeDeviceConfiguration(writer: ProtoWriter, device: DeviceProfile): void {
    writer
        .varint(1, device.touchScreen)
        .varint(2, device.keyboard)
        .varint(3, device.navigation)
        .varint(4, device.screenLayout)
        .bool(5, false)
        .bool(6, false)
        .varint(7, device.screen.density)
        .varint(8, device.glVersion)
        .strings(9, device.sharedLibraries)
        .strings(10, device.features)
        .strings(11, device.platforms)
        .varint(12, device.screen.width)
        .varint(13, device.screen.height)
        .strings(14, device.locales)
        .strings(15, device.glExtensions)
        .varint(16, 0)
        .varint(19, 0)
        .varint(20, TOTAL_MEMORY_BYTES)
        .varint(21, CPU_CORES);
    for (const feature of device.features) {
        writer.message(26, (w) => w.string(1, feature).varint(2, 0));
    }
}

export function encodeCheckinRequest(device: DeviceProfile, timestampSeconds: number): Uint8Array {
    const { build } = device;
    return new ProtoWriter()
        .varint(2, 0)
        .message(4, (checkin) => {
            checkin
                .message(1, (b) => {
                    b.string(1, build.id)
                        .string(2, build.product)
                        .string(3, build.carrier)
                        .string(4, build.radio)
                        .string(5, build.bootloader)
                        .string(6, build.client)
                        .varint(7, timestampSeconds)
                        .varint(8, build.googleServices)
                        .string(9, build.device)
                        .varint(10, build.sdkVersion)
                        .string(11, build.model)
                        .string(12, build.manufacturer)
                        .string(13, build.buildProduct)
                        .bool(14, build.otaInstalled);
                })
                .varint(2, 0)
                .string(6, device.cellOperator)
                .string(7, device.simOperator)
                .string(8, device.roaming)
                .varint(9, 0);
        })
        .string(6, "en_GB")
        .string(12, device.timeZone)
        .varint(14, 3)
        .message(18, (config) => { writeDeviceConfiguration(config, device); })
        .varint(20, 0)
        .finish();
}

export function encodeUploadDeviceConfigRequest(device: DeviceProfile): Uint8Array {
    return new ProtoWriter().message(1, (config) => { writeDeviceConfiguration(config, device); }).finish();
}

export interface CheckinResult {
    readonly gsfId: string;
    readonly deviceCheckinConsistencyToken: string | undefined;
}

export function decodeCheckinResponse(bytes: Uint8Array): CheckinResult {
    const response = ProtoMessage.decode(bytes);
    const androidId = response.fixed64(7);
    if (androidId === undefined || androidId === 0n) {
        throw new ProtoDecodeError("checkin response is missing androidId");
    }
    return { gsfId: androidId.toString(16), deviceCheckinConsistencyToken: response.string(12) };
}

export function decodePayload(bytes: Uint8Array): ProtoMessage | undefined {
    return ProtoMessage.decode(bytes).message(1);
}

const PayloadField = {
    details: 2,
    buy: 4,
    toc: 6,
    delivery: 21,
    uploadDeviceConfig: 28,
} as const;

export function readUploadDeviceConfigToken(payload: ProtoMessage): string | undefined {
    return payload.message(PayloadField.uploadDeviceConfig)?.string(1);
}

export interface TocResult {
    readonly tosContent: string | undefined;
    readonly tosToken: string | undefined;
    readonly cookie: string | undefined;
}

export function readToc(payload: ProtoMessage): TocResult {
    const toc = payload.message(PayloadField.toc);
    return { tosContent: toc?.string(3), tosToken: toc?.string(7), cookie: toc?.string(22) };
}

export interface AppDetails {
    readonly packageName: string;
    readonly title: string | undefined;
    readonly versionCode: number;
    readonly versionName: string | undefined;
    readonly updatedOn: string | undefined;
    readonly downloadSize: number | undefined;
    readonly targetSdkVersion: number | undefined;
    readonly recentChangesHtml: string | undefined;
}

export function readAppDetails(payload: ProtoMessage): AppDetails {
    const item = payload.message(PayloadField.details)?.message(4);
    const appDetails = item?.message(13)?.message(1);
    const versionCode = appDetails?.int(3);
    if (item === undefined || appDetails === undefined || versionCode === undefined) {
        throw new ProtoDecodeError("details response is missing app details");
    }
    return {
        packageName: item.string(1) ?? "",
        title: item.string(5),
        versionCode,
        versionName: appDetails.string(4),
        updatedOn: appDetails.string(16),
        downloadSize: appDetails.int(9),
        targetSdkVersion: appDetails.int(32),
        recentChangesHtml: appDetails.string(15),
    };
}

export interface SplitDelivery {
    readonly name: string;
    readonly downloadUrl: string;
}

export interface AppDelivery {
    readonly downloadUrl: string | undefined;
    readonly splits: readonly SplitDelivery[];
}

export function readAppDelivery(payload: ProtoMessage): AppDelivery | undefined {
    const data = payload.message(PayloadField.delivery)?.message(2);
    if (data === undefined) return undefined;
    const splits = data.messages(15).flatMap((split): SplitDelivery[] => {
        const name = split.string(1);
        const downloadUrl = split.string(5);
        return name !== undefined && downloadUrl !== undefined ? [{ name, downloadUrl }] : [];
    });
    return { downloadUrl: data.string(3), splits };
}
