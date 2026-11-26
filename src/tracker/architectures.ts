import { emulatorX86, emulatorX8664, pixel3a, redmi4, type DeviceProfile } from "../gplay/devices.ts";

export const ARCHITECTURES = ["arm64_v8a", "armeabi_v7a", "x86_64", "x86"] as const;
export type Architecture = (typeof ARCHITECTURES)[number];

export const DEVICE_FOR_ARCHITECTURE: Readonly<Record<Architecture, DeviceProfile>> = {
    arm64_v8a: pixel3a,
    armeabi_v7a: redmi4,
    x86_64: emulatorX8664,
    x86: emulatorX86,
};

// config.hdpi only exists in the 32-bit ARM delivery.
export function architectureForSplit(split: string): Architecture {
    switch (split) {
        case "config.armeabi_v7a":
        case "config.hdpi":
            return "armeabi_v7a";
        case "config.x86_64":
            return "x86_64";
        case "config.x86":
            return "x86";
        default:
            return "arm64_v8a";
    }
}
