export const WireType = {
    Varint: 0,
    Fixed64: 1,
    LengthDelimited: 2,
    StartGroup: 3,
    EndGroup: 4,
    Fixed32: 5,
} as const;
export type WireType = (typeof WireType)[keyof typeof WireType];

export class ProtoDecodeError extends Error {
    override readonly name = "ProtoDecodeError";
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const UINT64_MASK = (1n << 64n) - 1n;

export class ProtoWriter {
    private readonly parts: Uint8Array[] = [];
    private scratch: number[] = [];

    varint(field: number, value: number | bigint): this {
        this.tag(field, WireType.Varint);
        this.rawVarint(BigInt(value));
        return this;
    }

    bool(field: number, value: boolean): this {
        return this.varint(field, value ? 1 : 0);
    }

    string(field: number, value: string): this {
        return this.bytes(field, textEncoder.encode(value));
    }

    strings(field: number, values: readonly string[]): this {
        for (const value of values) this.string(field, value);
        return this;
    }

    bytes(field: number, value: Uint8Array): this {
        this.tag(field, WireType.LengthDelimited);
        this.rawVarint(BigInt(value.length));
        this.flushScratch();
        this.parts.push(value);
        return this;
    }

    message(field: number, build: (writer: ProtoWriter) => void): this {
        const nested = new ProtoWriter();
        build(nested);
        return this.bytes(field, nested.finish());
    }

    finish(): Uint8Array {
        this.flushScratch();
        const length = this.parts.reduce((sum, part) => sum + part.length, 0);
        const out = new Uint8Array(length);
        let offset = 0;
        for (const part of this.parts) {
            out.set(part, offset);
            offset += part.length;
        }
        return out;
    }

    private tag(field: number, wireType: WireType): void {
        this.rawVarint(BigInt(field) << 3n | BigInt(wireType));
    }

    private rawVarint(value: bigint): void {
        let remaining = value & UINT64_MASK;
        while (remaining > 0x7fn) {
            this.scratch.push(Number(remaining & 0x7fn) | 0x80);
            remaining >>= 7n;
        }
        this.scratch.push(Number(remaining));
    }

    private flushScratch(): void {
        if (this.scratch.length === 0) return;
        this.parts.push(Uint8Array.from(this.scratch));
        this.scratch = [];
    }
}

export type ProtoValue =
    | { readonly wireType: typeof WireType.Varint; readonly value: bigint }
    | { readonly wireType: typeof WireType.Fixed64; readonly value: bigint }
    | { readonly wireType: typeof WireType.LengthDelimited; readonly value: Uint8Array }
    | { readonly wireType: typeof WireType.StartGroup; readonly value: ProtoMessage }
    | { readonly wireType: typeof WireType.Fixed32; readonly value: number };

export class ProtoMessage {
    private readonly fields: ReadonlyMap<number, readonly ProtoValue[]>;

    private constructor(fields: ReadonlyMap<number, readonly ProtoValue[]>) {
        this.fields = fields;
    }

    static decode(bytes: Uint8Array): ProtoMessage {
        const reader = new Reader(bytes);
        const message = reader.readFields(undefined);
        if (!reader.done) throw new ProtoDecodeError("trailing data after message");
        return message;
    }

    static fromFields(fields: ReadonlyMap<number, readonly ProtoValue[]>): ProtoMessage {
        return new ProtoMessage(fields);
    }

    has(field: number): boolean {
        return this.fields.has(field);
    }

    varint(field: number): bigint | undefined {
        return this.last(field, WireType.Varint)?.value;
    }

    int(field: number): number | undefined {
        const value = this.varint(field);
        return value === undefined ? undefined : Number(BigInt.asIntN(64, value));
    }

    bool(field: number): boolean | undefined {
        const value = this.varint(field);
        return value === undefined ? undefined : value !== 0n;
    }

    fixed64(field: number): bigint | undefined {
        return this.last(field, WireType.Fixed64)?.value;
    }

    bytes(field: number): Uint8Array | undefined {
        return this.last(field, WireType.LengthDelimited)?.value;
    }

    string(field: number): string | undefined {
        const value = this.bytes(field);
        return value === undefined ? undefined : decodeUtf8(value, field);
    }

    strings(field: number): string[] {
        return this.all(field, WireType.LengthDelimited).map((entry) => decodeUtf8(entry.value, field));
    }

    message(field: number): ProtoMessage | undefined {
        const occurrences = this.all(field, WireType.LengthDelimited);
        if (occurrences.length === 0) return undefined;
        return decodeNested(concat(occurrences.map((entry) => entry.value)), field);
    }

    messages(field: number): ProtoMessage[] {
        return this.all(field, WireType.LengthDelimited).map((entry) => decodeNested(entry.value, field));
    }

    group(field: number): ProtoMessage | undefined {
        return this.last(field, WireType.StartGroup)?.value;
    }

    private all<W extends ProtoValue["wireType"]>(field: number, wireType: W): Extract<ProtoValue, { wireType: W }>[] {
        const values = this.fields.get(field) ?? [];
        return values.map((entry) => {
            if (entry.wireType !== wireType) {
                throw new ProtoDecodeError(`field ${field}: expected wire type ${wireType}, got ${entry.wireType}`);
            }
            return entry as Extract<ProtoValue, { wireType: W }>;
        });
    }

    private last<W extends ProtoValue["wireType"]>(field: number, wireType: W): Extract<ProtoValue, { wireType: W }> | undefined {
        return this.all(field, wireType).at(-1);
    }
}

class Reader {
    private readonly bytes: Uint8Array;
    private offset = 0;

    constructor(bytes: Uint8Array) {
        this.bytes = bytes;
    }

    get done(): boolean {
        return this.offset >= this.bytes.length;
    }

    readFields(groupField: number | undefined): ProtoMessage {
        const fields = new Map<number, ProtoValue[]>();
        while (!this.done) {
            const tag = this.varint();
            const field = Number(tag >> 3n);
            const wireType = Number(tag & 7n);
            if (field === 0) throw new ProtoDecodeError("invalid field number 0");

            if (wireType === WireType.EndGroup) {
                if (field !== groupField) throw new ProtoDecodeError(`unexpected end group for field ${field}`);
                return ProtoMessage.fromFields(fields);
            }

            const value = this.value(field, wireType);
            const existing = fields.get(field);
            if (existing) existing.push(value);
            else fields.set(field, [value]);
        }
        if (groupField !== undefined) throw new ProtoDecodeError(`unterminated group for field ${groupField}`);
        return ProtoMessage.fromFields(fields);
    }

    private value(field: number, wireType: number): ProtoValue {
        switch (wireType) {
            case WireType.Varint:
                return { wireType, value: this.varint() };
            case WireType.Fixed64: {
                const view = this.take(8);
                return { wireType, value: new DataView(view.buffer, view.byteOffset, 8).getBigUint64(0, true) };
            }
            case WireType.LengthDelimited: {
                const length = this.varint();
                if (length > BigInt(this.bytes.length - this.offset)) {
                    throw new ProtoDecodeError(`field ${field}: length ${length} exceeds remaining input`);
                }
                return { wireType, value: this.take(Number(length)) };
            }
            case WireType.StartGroup:
                return { wireType, value: this.readFields(field) };
            case WireType.Fixed32: {
                const view = this.take(4);
                return { wireType, value: new DataView(view.buffer, view.byteOffset, 4).getUint32(0, true) };
            }
            default:
                throw new ProtoDecodeError(`field ${field}: unsupported wire type ${wireType}`);
        }
    }

    private varint(): bigint {
        let result = 0n;
        for (let shift = 0n; shift < 70n; shift += 7n) {
            const byte = this.bytes[this.offset++];
            if (byte === undefined) throw new ProtoDecodeError("truncated varint");
            result |= BigInt(byte & 0x7f) << shift;
            if ((byte & 0x80) === 0) return result & UINT64_MASK;
        }
        throw new ProtoDecodeError("varint too long");
    }

    private take(length: number): Uint8Array {
        if (this.offset + length > this.bytes.length) throw new ProtoDecodeError("unexpected end of input");
        const slice = this.bytes.subarray(this.offset, this.offset + length);
        this.offset += length;
        return slice;
    }
}

function decodeNested(bytes: Uint8Array, field: number): ProtoMessage {
    try {
        return ProtoMessage.decode(bytes);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new ProtoDecodeError(`field ${field}: invalid embedded message: ${reason}`);
    }
}

function decodeUtf8(bytes: Uint8Array, field: number): string {
    try {
        return textDecoder.decode(bytes);
    } catch {
        throw new ProtoDecodeError(`field ${field}: invalid UTF-8 string`);
    }
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}
