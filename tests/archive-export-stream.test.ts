import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdir, mkdtemp, rm, symlink, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describe, it} from "node:test";
import {GET} from "../app/api/archives/[archiveId]/export/route.ts";
import {exportArchivedGrowZip} from "../lib/archive-export.ts";

async function withTempDataDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "growcast-archive-export-"));
    const previous = process.env.GROWCAST_DATA_DIR;
    process.env.GROWCAST_DATA_DIR = dir;
    try {
        return await fn(dir);
    } finally {
        if (previous === undefined) {
            delete process.env.GROWCAST_DATA_DIR;
        } else {
            process.env.GROWCAST_DATA_DIR = previous;
        }
        await rm(dir, {recursive: true, force: true});
    }
}

async function writeArchive(dir: string, archiveId: string, files: Record<string, string | Buffer>): Promise<string> {
    const root = path.join(dir, "archives", archiveId);
    await mkdir(root, {recursive: true});
    await writeFile(
        path.join(root, "grow.json"),
        JSON.stringify({
            archivedAt: "2026-04-20T12:00:00.000Z",
            completion: {harvestedAt: "2026-04-20", yieldGrams: 10, finalNotes: "zip"},
            media: {snapshotCount: 1, hasTimelapse: false, pictureCount: 0, harvestCount: 0},
            grow: {id: "grow-zip", name: "Zip Run", plant: "Mint"},
            pluginArchives: [],
        }),
    );
    for (const [rel, contents] of Object.entries(files)) {
        const dest = path.join(root, rel);
        await mkdir(path.dirname(dest), {recursive: true});
        await writeFile(dest, contents);
    }
    return root;
}

function unzipNamesAndContents(zipPath: string): Record<string, string> {
    const py = spawnSync(
        "python3",
        [
            "-c",
            "import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n:z.read(n).decode('utf-8','replace') for n in z.namelist()}))",
            zipPath,
        ],
        {encoding: "utf8"},
    );
    assert.equal(py.status, 0, py.stderr);
    return JSON.parse(py.stdout) as Record<string, string>;
}

async function exportParams(archiveId: string) {
    return {params: Promise.resolve({archiveId})};
}

describe("archive zip export stream", {concurrency: 1}, () => {
    it("streams a zip larger than one read chunk without changing file bytes", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-chunks";
            const payload = Buffer.alloc(200_000, 0x5a);
            await writeArchive(dir, archiveId, {"snapshots/hero.jpg": payload});
            const response = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            assert.equal(response.status, 200);
            const reader = response.body?.getReader();
            assert.ok(reader);
            const held: Uint8Array[] = [];
            for (;;) {
                const {done, value} = await reader.read();
                if (done) {
                    break;
                }
                held.push(value);
            }
            const zipPath = path.join(dir, "chunks.zip");
            await writeFile(zipPath, Buffer.concat(held.map((chunk) => Buffer.from(chunk))));
            const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
            assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);
            const py = spawnSync(
                "python3",
                [
                    "-c",
                    "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\ndata=z.read(sys.argv[2])\nprint(len(data), data[:1].hex(), data[-1:].hex(), data.count(bytes([0x5a])))",
                    zipPath,
                    `${archiveId}/snapshots/hero.jpg`,
                ],
                {encoding: "utf8"},
            );
            assert.equal(py.status, 0, py.stderr);
            assert.equal(py.stdout.trim(), "200000 5a 5a 200000");
        });
    });

    it("builds a zip that unzip and zipfile can open with the same names and contents", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-stream";
            await writeArchive(dir, archiveId, {
                "snapshots/hero.jpg": "pic-bytes",
                "notes.txt": "hello-archive",
            });
            const exported = await exportArchivedGrowZip(archiveId);
            assert.equal(exported.ok, true);
            if (!exported.ok) {
                return;
            }
            const zipPath = path.join(dir, "out.zip");
            await writeFile(zipPath, exported.bytes);

            const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
            assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);

            const extracted = unzipNamesAndContents(zipPath);
            assert.equal(extracted[`${archiveId}/snapshots/hero.jpg`], "pic-bytes");
            assert.equal(extracted[`${archiveId}/notes.txt`], "hello-archive");
            assert.equal(extracted[`${archiveId}/grow.json`]?.includes("Zip Run"), true);
        });
    });

    it("skips symlinks and paths outside the archive", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-skip";
            const root = await writeArchive(dir, archiveId, {"keep.txt": "keep-me"});
            const outside = path.join(dir, "outside-secret.txt");
            await writeFile(outside, "outside-secret");
            try {
                await symlink(outside, path.join(root, "link-out.txt"));
            } catch {
                return;
            }
            const exported = await exportArchivedGrowZip(archiveId);
            assert.equal(exported.ok, true);
            if (!exported.ok) {
                return;
            }
            const zipPath = path.join(dir, "skip.zip");
            await writeFile(zipPath, exported.bytes);
            const extracted = unzipNamesAndContents(zipPath);
            assert.equal(extracted[`${archiveId}/keep.txt`], "keep-me");
            assert.equal(extracted[`${archiveId}/link-out.txt`], undefined);
            assert.equal(Object.values(extracted).includes("outside-secret"), false);
        });
    });

    it("does not hang when a listed file disappears during export", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-gone";
            const root = await writeArchive(dir, archiveId, {"gone.txt": "soon-gone", "stay.txt": "stay"});
            const pending = exportArchivedGrowZip(archiveId);
            await rm(path.join(root, "gone.txt"), {force: true});
            const finished = await Promise.race([
                pending.then(() => "done", () => "done"),
                new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 2000)),
            ]);
            assert.equal(finished, "done");
        });
    });

    it("allows one export at a time by default and returns 429 with Retry-After", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-limit";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const first = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            try {
                assert.equal(first.status, 200);
                const busy = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                try {
                    assert.equal(busy.status, 429);
                    assert.equal(busy.headers.get("retry-after"), "5");
                } finally {
                    await busy.body?.cancel();
                }
            } finally {
                await first.body?.cancel();
            }
        });
    });

    it("releases the export slot when the client disconnects", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-abort";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const abort = new AbortController();
            const first = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {signal: abort.signal}),
                await exportParams(archiveId),
            );
            assert.equal(first.status, 200);
            const held = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            try {
                assert.equal(held.status, 429);
            } finally {
                await held.body?.cancel();
            }
            abort.abort();
            await first.body?.cancel();
            const second = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            assert.equal(second.status, 200);
            await second.body?.cancel();
        });
    });

    it("releases the export slot when a client reads too slowly", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-slow";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const previous = process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
            process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = "40";
            try {
                const first = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(first.status, 200);
                const held = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                try {
                    assert.equal(held.status, 429);
                } finally {
                    await held.body?.cancel();
                }
                await new Promise((resolve) => setTimeout(resolve, 80));
                const second = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(second.status, 200);
                await first.body?.cancel();
                await second.body?.cancel();
            } finally {
                if (previous === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = previous;
                }
            }
        });
    });
});
