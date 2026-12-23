import {crc32} from "node:zlib";

type ZipEntry = {
    name: string;
    data: Buffer;
};

function dosDateTime(now = new Date()): {time: number; date: number} {
    const year = Math.max(1980, now.getUTCFullYear());
    const date = ((year - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
    const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | Math.floor(now.getUTCSeconds() / 2);
    return {time, date};
}

function u16(value: number): Buffer {
    const buf = Buffer.alloc(2);
    buf.writeUInt16LE(value, 0);
    return buf;
}

function u32(value: number): Buffer {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(value >>> 0, 0);
    return buf;
}

export function zipStoreName(name: string): Buffer {
    return Buffer.from(name.replace(/\\/g, "/"), "utf8");
}

export function zipStoreDosDateTime(now = new Date()): {time: number; date: number} {
    return dosDateTime(now);
}

export function zipStoreLocalHeader(
    name: Buffer,
    crc: number,
    size: number,
    time: number,
    date: number,
): Buffer {
    return Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
        u16(20),
        u16(0),
        u16(0),
        u16(time),
        u16(date),
        u32(crc),
        u32(size),
        u32(size),
        u16(name.length),
        u16(0),
        name,
    ]);
}

export function zipStoreCentralHeader(
    name: Buffer,
    crc: number,
    size: number,
    offset: number,
    time: number,
    date: number,
): Buffer {
    return Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x01, 0x02]),
        u16(20),
        u16(20),
        u16(0),
        u16(0),
        u16(time),
        u16(date),
        u32(crc),
        u32(size),
        u32(size),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
    ]);
}

export function zipStoreEnd(entryCount: number, centralSize: number, centralOffset: number): Buffer {
    return Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x05, 0x06]),
        u16(0),
        u16(0),
        u16(entryCount),
        u16(entryCount),
        u32(centralSize),
        u32(centralOffset),
        u16(0),
    ]);
}

/**
 * Uncompressed ZIP (STORE). Enough for archive downloads without extra deps.
 */
export function buildZipStore(entries: ZipEntry[], now = new Date()): Buffer {
    const {time, date} = dosDateTime(now);
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
        const data = entry.data;
        const crc = crc32(data) >>> 0;
        const local = Buffer.concat([
            Buffer.from([0x50, 0x4b, 0x03, 0x04]),
            u16(20),
            u16(0),
            u16(0),
            u16(time),
            u16(date),
            u32(crc),
            u32(data.length),
            u32(data.length),
            u16(name.length),
            u16(0),
            name,
            data,
        ]);
        const central = Buffer.concat([
            Buffer.from([0x50, 0x4b, 0x01, 0x02]),
            u16(20),
            u16(20),
            u16(0),
            u16(0),
            u16(time),
            u16(date),
            u32(crc),
            u32(data.length),
            u32(data.length),
            u16(name.length),
            u16(0),
            u16(0),
            u16(0),
            u16(0),
            u32(0),
            u32(offset),
            name,
        ]);
        locals.push(local);
        centrals.push(central);
        offset += local.length;
    }
    const centralDir = Buffer.concat(centrals);
    const eocd = Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x05, 0x06]),
        u16(0),
        u16(0),
        u16(entries.length),
        u16(entries.length),
        u32(centralDir.length),
        u32(offset),
        u16(0),
    ]);
    return Buffer.concat([...locals, centralDir, eocd]);
}
