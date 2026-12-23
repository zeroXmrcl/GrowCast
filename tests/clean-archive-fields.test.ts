import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {access, chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describe, it} from "node:test";

const SCRIPT = path.join(process.cwd(), "scripts", "clean-archive-fields.mjs");
const SERIAL = "AABBCCDDEEFF";

function runScript(args: string[]): Promise<{code: number; stdout: string; stderr: string}> {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [SCRIPT, ...args], {stdio: ["ignore", "pipe", "pipe"]});
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
            stdout += String(chunk);
        });
        child.stderr.on("data", (chunk) => {
            stderr += String(chunk);
        });
        child.on("error", reject);
        child.on("close", (code) => {
            resolve({code: code ?? 1, stdout, stderr});
        });
    });
}

describe("clean-archive-fields script", {concurrency: 1}, () => {
    it("dry-runs, writes, and reports zero changes on a second run", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-archive-"));
        const pluginsDir = path.join(root, "plugins");
        const archiveDir = path.join(root, "archive");
        try {
            await mkdir(path.join(pluginsDir, "example"), {recursive: true});
            await mkdir(path.join(archiveDir, "plugins", "community.example", "series"), {recursive: true});
            await writeFile(path.join(pluginsDir, "example", "plugin.json"), JSON.stringify({
                id: "community.example",
                publicLive: {metrics: ["pv.power"]},
            }));
            const statePath = path.join(archiveDir, "plugins", "community.example", "state.json");
            const seriesPath = path.join(archiveDir, "plugins", "community.example", "series", "day.jsonl");
            const imagePath = path.join(archiveDir, "photo.webp");
            await writeFile(statePath, `${JSON.stringify({
                devices: [{serial: SERIAL, name: "light"}],
                metrics: {"pv.power": {value: 10}, "house.power": {value: 20}},
            }, null, 2)}\n`);
            await writeFile(seriesPath, `${JSON.stringify({
                t: "2026-04-20T12:00:00.000Z",
                metrics: {"pv.power": 10, "house.power": 20, "grid.power": 4},
            })}\n`);
            await writeFile(imagePath, "image-bytes");
            const beforeState = await readFile(statePath, "utf8");
            const beforeSeries = await readFile(seriesPath, "utf8");

            const dry = await runScript([archiveDir, "--plugins", pluginsDir]);
            assert.equal(dry.code, 0, dry.stderr);
            assert.match(dry.stdout, /state\.json/);
            assert.equal(dry.stdout.includes(SERIAL), false);
            assert.equal(dry.stderr.includes(SERIAL), false);
            assert.equal(await readFile(statePath, "utf8"), beforeState);
            assert.equal(await readFile(seriesPath, "utf8"), beforeSeries);

            const written = await runScript([archiveDir, "--plugins", pluginsDir, "--write"]);
            assert.equal(written.code, 0, written.stderr);
            assert.equal(written.stdout.includes(SERIAL), false);
            const cleaned = JSON.parse(await readFile(statePath, "utf8")) as {
                devices: Array<{serial?: string; name: string}>;
                metrics: Record<string, unknown>;
            };
            assert.equal(cleaned.devices[0]?.serial, "DEVICE1");
            assert.equal(cleaned.devices[0]?.name, "light");
            assert.deepEqual(Object.keys(cleaned.metrics), ["pv.power"]);
            const series = JSON.parse((await readFile(seriesPath, "utf8")).trim()) as {metrics: Record<string, number>};
            assert.deepEqual(series.metrics, {"pv.power": 10});
            assert.equal(await readFile(imagePath, "utf8"), "image-bytes");

            const second = await runScript([archiveDir, "--plugins", pluginsDir, "--write"]);
            assert.equal(second.code, 0, second.stderr);
            assert.match(second.stdout, /^0 files\n$/);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("leaves an invalid file unchanged and exits non-zero", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-invalid-"));
        try {
            const good = path.join(root, "good.json");
            const bad = path.join(root, "bad.json");
            await writeFile(good, `${JSON.stringify({serial: SERIAL, ok: true})}\n`);
            await writeFile(bad, "{");
            const beforeGood = await readFile(good, "utf8");
            await access(SCRIPT);
            const result = await runScript([root, "--write"]);
            assert.notEqual(result.code, 0);
            assert.match(result.stderr, /unreadable archive file/);
            assert.equal(result.stdout.includes(SERIAL), false);
            assert.equal(result.stderr.includes(SERIAL), false);
            assert.equal(await readFile(bad, "utf8"), "{");
            assert.equal(await readFile(good, "utf8"), beforeGood);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("repairs NUL-prefixed JSONL lines and drops a half-written last line", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-jsonl-"));
        try {
            const dayPath = path.join(root, "day.jsonl");
            const valid = JSON.stringify({serial: SERIAL, watts: 4});
            await writeFile(dayPath, `\0\0${valid}\n{"t":"partial"`);
            const result = await runScript([root, "--write"]);
            assert.equal(result.code, 0, result.stderr);
            assert.match(result.stdout, /repaired=1/);
            assert.match(result.stdout, /invalid=1/);
            assert.equal(result.stdout.includes(SERIAL), false);
            assert.equal(result.stderr.includes(SERIAL), false);
            const cleaned = await readFile(dayPath, "utf8");
            assert.equal(cleaned.includes("\0"), false);
            assert.equal(cleaned.includes("partial"), false);
            const row = JSON.parse(cleaned.trim()) as {serial: string; watts: number};
            assert.equal(row.serial, "DEVICE1");
            assert.equal(row.watts, 4);
            const second = await runScript([root, "--write"]);
            assert.equal(second.code, 0, second.stderr);
            assert.match(second.stdout, /^0 files\n$/);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("fails before changing files when the plugins folder is missing", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-plugins-"));
        try {
            const statePath = path.join(root, "state.json");
            await writeFile(statePath, `${JSON.stringify({
                metrics: {"pv.power": {value: 1}, "grid.power": {value: 2}},
            })}\n`);
            const before = await readFile(statePath, "utf8");
            const result = await runScript([root, "--plugins", path.join(root, "missing-plugins"), "--write"]);
            assert.notEqual(result.code, 0);
            assert.equal(await readFile(statePath, "utf8"), before);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("prints a notice when a plugin has metrics but no public list", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-notice-"));
        const pluginsDir = path.join(root, "plugins");
        const archiveDir = path.join(root, "archive");
        try {
            await mkdir(path.join(pluginsDir, "example"), {recursive: true});
            await mkdir(path.join(archiveDir, "plugins", "community.example", "series"), {recursive: true});
            await writeFile(path.join(pluginsDir, "example", "plugin.json"), JSON.stringify({
                id: "community.example",
            }));
            await writeFile(
                path.join(archiveDir, "plugins", "community.example", "state.json"),
                `${JSON.stringify({metrics: {"pv.power": {value: 3}, "house.power": {value: 8}}})}\n`,
            );
            await writeFile(
                path.join(archiveDir, "plugins", "community.example", "series", "day.jsonl"),
                `${JSON.stringify({t: "2026-04-20T12:00:00.000Z", metrics: {"pv.power": 3, "grid.power": 1}})}\n`,
            );
            const result = await runScript([archiveDir, "--plugins", pluginsDir]);
            assert.equal(result.code, 0, result.stderr);
            assert.match(result.stdout, /community\.example: no public metric list, only household names removed/);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("replaces a short serial only as a whole value or key prefix", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-short-"));
        try {
            const file = path.join(root, "energy.json");
            await writeFile(file, `${JSON.stringify({
                devices: [{serial: "A1", name: "A10"}],
                label: "panel A1",
                count: 1,
                samples: {"A1:light": 7, A10: 8},
            })}\n`);
            const result = await runScript([root, "--write"]);
            assert.equal(result.code, 0, result.stderr);
            const cleaned = JSON.parse(await readFile(file, "utf8")) as {
                devices: Array<{serial: string; name: string}>;
                label: string;
                count: number;
                samples: Record<string, number>;
            };
            assert.equal(cleaned.devices[0]?.serial, "DEVICE1");
            assert.equal(cleaned.devices[0]?.name, "A10");
            assert.equal(cleaned.label, "panel A1");
            assert.equal(cleaned.count, 1);
            assert.equal(cleaned.samples["DEVICE1:light"], 7);
            assert.equal(cleaned.samples.A10, 8);
            assert.equal(cleaned.samples["A1:light"], undefined);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });

    it("does not follow symlinks and keeps mode and modification time", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "growcast-clean-meta-"));
        try {
            const archiveDir = path.join(root, "archive");
            const outside = path.join(root, "outside.json");
            await mkdir(archiveDir, {recursive: true});
            await writeFile(outside, `${JSON.stringify({serial: SERIAL, keep: true})}\n`);
            await symlink(outside, path.join(archiveDir, "link.json"));
            const target = path.join(archiveDir, "data.json");
            await writeFile(target, `${JSON.stringify({devices: [{serial: SERIAL}], watts: 3})}\n`);
            await chmod(target, 0o640);
            const stamp = new Date("2026-04-20T12:34:56.000Z");
            await utimes(target, stamp, stamp);
            const beforeOutside = await readFile(outside, "utf8");

            const result = await runScript([archiveDir, "--write"]);
            assert.equal(result.code, 0, result.stderr);
            assert.equal(await readFile(outside, "utf8"), beforeOutside);
            const cleaned = JSON.parse(await readFile(target, "utf8")) as {devices: Array<{serial: string}>; watts: number};
            assert.equal(cleaned.devices[0]?.serial, "DEVICE1");
            assert.equal(cleaned.watts, 3);
            const info = await lstat(target);
            assert.equal(info.mode & 0o777, 0o640);
            assert.equal(Math.trunc(info.mtimeMs), stamp.getTime());
            assert.equal(info.uid, (await lstat(archiveDir)).uid);
        } finally {
            await rm(root, {recursive: true, force: true});
        }
    });
});
