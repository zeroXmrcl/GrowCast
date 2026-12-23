#!/usr/bin/env node
import path from "node:path";
import {cleanArchiveDirectory} from "../lib/archive-fields.mjs";

function usage() {
    console.error("Usage: node scripts/clean-archive-fields.mjs <archive-dir> [--plugins <plugins-dir>] [--metrics <pluginId>=a,b,c] [--write]");
}

function parseArgs(argv) {
    const metrics = {};
    let archiveDir = "";
    let pluginsDir;
    let write = false;
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--write") {
            write = true;
            continue;
        }
        if (arg === "--plugins") {
            pluginsDir = argv[index + 1];
            index += 1;
            continue;
        }
        if (arg === "--metrics") {
            const raw = argv[index + 1] ?? "";
            index += 1;
            const split = raw.indexOf("=");
            if (split <= 0) {
                throw new Error("invalid --metrics value");
            }
            const pluginId = raw.slice(0, split);
            const list = raw.slice(split + 1).split(",").map((item) => item.trim()).filter(Boolean);
            metrics[pluginId] = list;
            continue;
        }
        if (arg.startsWith("-")) {
            throw new Error("unknown option");
        }
        if (archiveDir) {
            throw new Error("unexpected argument");
        }
        archiveDir = arg;
    }
    if (!archiveDir) {
        throw new Error("archive directory is required");
    }
    return {
        archiveDir: path.resolve(archiveDir),
        pluginsDir: pluginsDir ? path.resolve(pluginsDir) : undefined,
        metrics,
        write,
    };
}

try {
    const options = parseArgs(process.argv.slice(2));
    const result = await cleanArchiveDirectory(options.archiveDir, {
        write: options.write,
        preserveMetadata: true,
        pluginsDir: options.pluginsDir,
        allowMissingPluginsDir: false,
        metrics: Object.keys(options.metrics).length > 0 ? options.metrics : undefined,
    });
    for (const notice of result.notices) {
        console.log(notice);
    }
    if (result.changes.length === 0) {
        console.log("0 files");
    } else {
        for (const change of result.changes) {
            console.log(`${change.file} serials=${change.serials} metrics=${change.metrics} lines=${change.lines} repaired=${change.repaired} invalid=${change.invalid}`);
        }
    }
} catch (error) {
    usage();
    console.error(error instanceof Error ? error.message : "clean failed");
    process.exitCode = 1;
}
