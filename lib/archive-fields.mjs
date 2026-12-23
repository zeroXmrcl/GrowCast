import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {chmod, chown, lstat, open, readdir, readFile, rename, unlink, utimes, writeFile} from "node:fs/promises";
import path from "node:path";

const SERIAL_FIELDS = new Set(["serial", "deviceserial", "deviceserialnum", "serialnumber"]);
const HOUSE_KEY = /^house\./i;
const FLOW_HOUSE_KEY = /^flow\..*house/i;

export function isSerialFieldName(name) {
    return SERIAL_FIELDS.has(String(name).toLowerCase());
}

export function normalizeSerial(value) {
    return String(value).replace(/:/g, "").toUpperCase();
}

function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sameJson(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

export function stripSerialFields(value) {
    if (Array.isArray(value)) {
        return value.map((item) => stripSerialFields(item));
    }
    if (!isPlainObject(value)) {
        return value;
    }
    const out = {};
    for (const [key, child] of Object.entries(value)) {
        if (isSerialFieldName(key)) {
            continue;
        }
        out[key] = stripSerialFields(child);
    }
    return out;
}

export function stripPublicPluginLive(live) {
    return stripSerialFields(live);
}

function collectSerials(value, found) {
    if (Array.isArray(value)) {
        for (const item of value) {
            collectSerials(item, found);
        }
        return;
    }
    if (!isPlainObject(value)) {
        return;
    }
    for (const [key, child] of Object.entries(value)) {
        if (isSerialFieldName(key) && (typeof child === "string" || typeof child === "number")) {
            const normalized = normalizeSerial(child);
            if (normalized) {
                found.add(normalized);
            }
        }
        collectSerials(child, found);
    }
}

function serialPattern(normalized) {
    const chars = [...normalized].map((char) => char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(chars.join(":?"), "gi");
}

function splitAliases(aliases) {
    return {
        longAliases: aliases.filter(([normalized]) => normalized.length >= 6),
        shortAliases: aliases.filter(([normalized]) => normalized.length < 6),
    };
}

function serialEquals(value, normalized) {
    return normalizeSerial(value) === normalized;
}

function replaceLongInString(text, aliases) {
    let next = text;
    let count = 0;
    for (const [normalized, alias] of aliases) {
        next = next.replace(serialPattern(normalized), () => {
            count += 1;
            return alias;
        });
    }
    return {text: next, count};
}

function replaceShortValue(text, aliases) {
    for (const [normalized, alias] of aliases) {
        if (serialEquals(text, normalized)) {
            return {text: alias, count: 1};
        }
    }
    return {text, count: 0};
}

function replaceShortKey(key, aliases) {
    const colon = key.indexOf(":");
    const prefix = colon === -1 ? key : key.slice(0, colon);
    const suffix = colon === -1 ? "" : key.slice(colon);
    for (const [normalized, alias] of aliases) {
        if (serialEquals(prefix, normalized)) {
            return {text: `${alias}${suffix}`, count: 1};
        }
    }
    return {text: key, count: 0};
}

function replaceInString(text, aliases) {
    const {longAliases, shortAliases} = splitAliases(aliases);
    const longReplaced = replaceLongInString(text, longAliases);
    const shortReplaced = replaceShortValue(longReplaced.text, shortAliases);
    return {text: shortReplaced.text, count: longReplaced.count + shortReplaced.count};
}

function replaceInKey(key, aliases) {
    const {longAliases, shortAliases} = splitAliases(aliases);
    const longReplaced = replaceLongInString(key, longAliases);
    const shortReplaced = replaceShortKey(longReplaced.text, shortAliases);
    return {text: shortReplaced.text, count: longReplaced.count + shortReplaced.count};
}

function replaceSerials(value, aliases) {
    if (typeof value === "string") {
        const replaced = replaceInString(value, aliases);
        return {value: replaced.text, count: replaced.count};
    }
    if (Array.isArray(value)) {
        let count = 0;
        const next = value.map((item) => {
            const replaced = replaceSerials(item, aliases);
            count += replaced.count;
            return replaced.value;
        });
        return {value: next, count};
    }
    if (!isPlainObject(value)) {
        return {value, count: 0};
    }
    let count = 0;
    const next = {};
    for (const [key, child] of Object.entries(value)) {
        const replacedKey = replaceInKey(key, aliases);
        const replacedChild = replaceSerials(child, aliases);
        count += replacedKey.count + replacedChild.count;
        next[replacedKey.text] = replacedChild.value;
    }
    return {value: next, count};
}

function textContainsSerial(text, normalized) {
    const pattern = serialPattern(normalized);
    return pattern.test(text);
}

function shouldDropKey(key) {
    return HOUSE_KEY.test(key) || FLOW_HOUSE_KEY.test(key) || key === "houseSelfSufficiencyPct";
}

function filterMetrics(metrics, allowed) {
    if (!isPlainObject(metrics)) {
        return {metrics, dropped: 0};
    }
    const next = {};
    let dropped = 0;
    for (const [key, value] of Object.entries(metrics)) {
        if (shouldDropKey(key) || (allowed && !allowed.has(key))) {
            dropped += 1;
            continue;
        }
        next[key] = value;
    }
    return {metrics: next, dropped};
}

function dropHouseKeys(value) {
    if (Array.isArray(value)) {
        let dropped = 0;
        const next = value.map((item) => {
            const cleaned = dropHouseKeys(item);
            dropped += cleaned.dropped;
            return cleaned.value;
        });
        return {value: next, dropped};
    }
    if (!isPlainObject(value)) {
        return {value, dropped: 0};
    }
    const next = {};
    let dropped = 0;
    for (const [key, child] of Object.entries(value)) {
        if (shouldDropKey(key)) {
            dropped += 1;
            continue;
        }
        const cleaned = dropHouseKeys(child);
        dropped += cleaned.dropped;
        next[key] = cleaned.value;
    }
    return {value: next, dropped};
}

function pluginIdFromRelative(relativePath) {
    const parts = relativePath.split("/");
    if (parts[0] === "plugins" && parts[1]) {
        return parts[1];
    }
    return null;
}

function isHouseholdTarget(relativePath) {
    const base = path.posix.basename(relativePath);
    if (base === "state.json") {
        return true;
    }
    return /(^|\/)series\/[^/]+\.jsonl$/i.test(relativePath);
}

function cleanHouseholdValue(value, allowed) {
    let dropped = 0;
    let next = value;
    if (isPlainObject(next) && "metrics" in next) {
        const filtered = filterMetrics(next.metrics, allowed);
        dropped += filtered.dropped;
        next = {...next, metrics: filtered.metrics};
    }
    const house = dropHouseKeys(next);
    dropped += house.dropped;
    return {value: house.value, dropped};
}

function parseJsonl(text) {
    const rows = [];
    let repaired = 0;
    let invalid = 0;
    for (const line of text.split(/\n/)) {
        if (line === "") {
            continue;
        }
        const stripped = line.replace(/\0/g, "");
        const hadNul = stripped !== line;
        if (stripped.trim() === "") {
            if (hadNul || line.trim() !== "") {
                invalid += 1;
            }
            continue;
        }
        try {
            rows.push({
                line: stripped,
                value: JSON.parse(stripped),
                repaired: hadNul,
            });
            if (hadNul) {
                repaired += 1;
            }
        } catch {
            invalid += 1;
        }
    }
    return {rows, repaired, invalid};
}

function formatJson(value, original) {
    const pretty = original.includes("\n");
    const body = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
    return original.endsWith("\n") ? `${body}\n` : body;
}

function formatJsonl(lines, original) {
    if (lines.length === 0) {
        return "";
    }
    const body = lines.join("\n");
    return original.endsWith("\n") || original === "" ? `${body}\n` : body;
}

async function readDataFile(absPath) {
    const handle = await open(absPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        return await handle.readFile("utf8");
    } finally {
        await handle.close();
    }
}

function unreadable(relativePath, cause) {
    const error = new Error(`unreadable archive file: ${relativePath}`);
    error.cause = cause;
    return error;
}

async function listArchiveDataFiles(root) {
    const files = [];
    async function walk(dir, relative) {
        const entries = await readdir(dir, {withFileTypes: true});
        for (const entry of entries) {
            const abs = path.join(dir, entry.name);
            const rel = relative ? `${relative}/${entry.name}` : entry.name;
            const info = await lstat(abs);
            if (info.isSymbolicLink()) {
                continue;
            }
            if (info.isDirectory()) {
                await walk(abs, rel);
                continue;
            }
            if (!info.isFile()) {
                continue;
            }
            const ext = path.extname(entry.name).toLowerCase();
            if (ext === ".json" || ext === ".jsonl") {
                files.push({abs, rel, stat: info});
            }
        }
    }
    const rootStat = await lstat(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new Error("archive directory is not a directory");
    }
    await walk(root, "");
    files.sort((a, b) => a.rel.localeCompare(b.rel));
    return files;
}

function archivePluginIdMatches(archivePluginId, pluginId, folderName) {
    return archivePluginId === pluginId
        || archivePluginId === folderName
        || archivePluginId.endsWith(`.${folderName}`);
}

function archiveHasPluginData(files, pluginId, folderName) {
    return files.some((file) => {
        const archivePluginId = pluginIdFromRelative(file.rel);
        return Boolean(archivePluginId) && archivePluginIdMatches(archivePluginId, pluginId, folderName);
    });
}

async function pluginsDirReadable(pluginsDir, allowMissing) {
    if (!pluginsDir) {
        return false;
    }
    try {
        const info = await lstat(pluginsDir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error("plugins directory cannot be read");
        }
        await readdir(pluginsDir);
        return true;
    } catch (error) {
        if (allowMissing && error && error.code === "ENOENT") {
            return false;
        }
        if (error instanceof Error && error.message === "plugins directory cannot be read") {
            throw error;
        }
        throw new Error("plugins directory cannot be read");
    }
}

async function loadPublicMetrics(pluginsDir, overrides, options = {}) {
    const map = new Map();
    if (overrides) {
        for (const [pluginId, metrics] of Object.entries(overrides)) {
            map.set(pluginId, new Set(metrics));
        }
    }
    const readable = await pluginsDirReadable(pluginsDir, options.allowMissingPluginsDir === true);
    if (!readable) {
        return map;
    }
    const entries = await readdir(pluginsDir, {withFileTypes: true});
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) {
            continue;
        }
        const manifestPath = path.join(pluginsDir, entry.name, "plugin.json");
        let raw;
        try {
            const info = await lstat(manifestPath);
            if (!info.isFile() || info.isSymbolicLink()) {
                throw new Error("unreadable plugin manifest");
            }
            raw = JSON.parse(await readFile(manifestPath, "utf8"));
        } catch {
            if (
                options.strictPluginManifests === true
                && archiveHasPluginData(options.archiveFiles ?? [], entry.name, entry.name)
            ) {
                throw new Error(`unreadable plugin manifest: ${entry.name}`);
            }
            continue;
        }
        if (!isPlainObject(raw) || typeof raw.id !== "string") {
            if (
                options.strictPluginManifests === true
                && archiveHasPluginData(options.archiveFiles ?? [], entry.name, entry.name)
            ) {
                throw new Error(`unreadable plugin manifest: ${entry.name}`);
            }
            continue;
        }
        if (map.has(raw.id)) {
            continue;
        }
        const metrics = raw.publicLive && isPlainObject(raw.publicLive) ? raw.publicLive.metrics : null;
        if (Array.isArray(metrics)) {
            map.set(raw.id, new Set(metrics.filter((item) => typeof item === "string")));
        }
    }
    return map;
}

async function pluginMetricNotices(files, publicMetrics) {
    const pluginIds = [...new Set(files.map((file) => pluginIdFromRelative(file.rel)).filter(Boolean))].sort();
    const notices = [];
    for (const pluginId of pluginIds) {
        if (publicMetrics.has(pluginId)) {
            continue;
        }
        const hasSeries = files.some((file) => file.rel.startsWith(`plugins/${pluginId}/series/`));
        let hasMetrics = hasSeries;
        const stateFile = files.find((file) => file.rel === `plugins/${pluginId}/state.json`);
        if (!hasMetrics && stateFile) {
            try {
                const parsed = JSON.parse(await readDataFile(stateFile.abs));
                hasMetrics = isPlainObject(parsed) && isPlainObject(parsed.metrics);
            } catch {
                hasMetrics = false;
            }
        }
        if (hasMetrics) {
            notices.push(`${pluginId}: no public metric list, only household names removed`);
        }
    }
    return notices;
}

function fileDigest(contents) {
    return {
        size: Buffer.byteLength(contents),
        sha256: createHash("sha256").update(contents).digest("hex"),
    };
}

function updateChecksums(value, digests) {
    if (Array.isArray(value)) {
        let changed = 0;
        const next = value.map((item) => {
            const updated = updateChecksums(item, digests);
            changed += updated.changed;
            return updated.value;
        });
        return {value: next, changed};
    }
    if (!isPlainObject(value)) {
        return {value, changed: 0};
    }
    const next = {};
    let changed = 0;
    for (const [key, child] of Object.entries(value)) {
        const updated = updateChecksums(child, digests);
        changed += updated.changed;
        next[key] = updated.value;
    }
    const fileRef = [next.file, next.path, next.name, next.relativePath].find((item) => typeof item === "string");
    const digest = typeof fileRef === "string"
        ? digests.get(fileRef) ?? digests.get(String(fileRef).replace(/^\/+/, ""))
        : null;
    if (digest) {
        for (const sizeKey of ["size", "bytes", "byteLength"]) {
            if (typeof next[sizeKey] === "number" && next[sizeKey] !== digest.size) {
                next[sizeKey] = digest.size;
                changed += 1;
            }
        }
        for (const hashKey of ["sha256", "checksum", "hash"]) {
            if (typeof next[hashKey] === "string" && /^[a-f0-9]{64}$/i.test(next[hashKey]) && next[hashKey] !== digest.sha256) {
                next[hashKey] = digest.sha256;
                changed += 1;
            }
        }
    }
    if (isPlainObject(next.files)) {
        for (const [name, child] of Object.entries(next.files)) {
            const digestForName = digests.get(name);
            if (!digestForName) {
                continue;
            }
            if (typeof child === "string" && /^[a-f0-9]{64}$/i.test(child) && child !== digestForName.sha256) {
                next.files[name] = digestForName.sha256;
                changed += 1;
            } else if (isPlainObject(child)) {
                const updated = updateChecksums({...child, file: child.file ?? name}, digests);
                if (updated.changed > 0) {
                    next.files[name] = updated.value;
                    changed += updated.changed;
                }
            }
        }
    }
    return {value: next, changed};
}

async function atomicWrite(absPath, contents, stat, preserveMetadata) {
    const tmp = `${absPath}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    try {
        await writeFile(tmp, contents, {encoding: "utf8", mode: preserveMetadata ? stat.mode & 0o777 : undefined});
        if (preserveMetadata) {
            await chmod(tmp, stat.mode & 0o777);
            try {
                await chown(tmp, stat.uid, stat.gid);
            } catch (error) {
                if (!error || (error.code !== "EPERM" && error.code !== "ENOSYS" && error.code !== "EINVAL")) {
                    throw error;
                }
            }
            await utimes(tmp, stat.atime, stat.mtime);
        }
        await rename(tmp, absPath);
        if (preserveMetadata) {
            await chmod(absPath, stat.mode & 0o777);
            try {
                await chown(absPath, stat.uid, stat.gid);
            } catch (error) {
                if (!error || (error.code !== "EPERM" && error.code !== "ENOSYS" && error.code !== "EINVAL")) {
                    throw error;
                }
            }
            await utimes(absPath, stat.atime, stat.mtime);
        }
    } catch (error) {
        await unlink(tmp).catch(() => undefined);
        throw error;
    }
}

async function readParsedFile(file) {
    let text;
    try {
        text = await readDataFile(file.abs);
        if (!file.rel.toLowerCase().endsWith(".jsonl")) {
            JSON.parse(text);
        }
    } catch (error) {
        throw unreadable(file.rel, error);
    }
    return text;
}

export async function cleanArchiveDirectory(archiveDir, options = {}) {
    const write = options.write === true;
    const preserveMetadata = options.preserveMetadata === true;
    if (options.pluginsDir) {
        await pluginsDirReadable(options.pluginsDir, options.allowMissingPluginsDir === true);
    }
    const files = await listArchiveDataFiles(archiveDir);

    const serials = new Set();
    for (const file of files) {
        const text = await readParsedFile(file);
        if (file.rel.toLowerCase().endsWith(".jsonl")) {
            for (const row of parseJsonl(text).rows) {
                collectSerials(row.value, serials);
            }
        } else {
            collectSerials(JSON.parse(text), serials);
        }
    }

    const aliases = [...serials]
        .sort((left, right) => right.length - left.length || left.localeCompare(right))
        .map((serial) => {
            const ordered = [...serials].sort();
            return [serial, `DEVICE${ordered.indexOf(serial) + 1}`];
        });
    const publicMetrics = await loadPublicMetrics(options.pluginsDir, options.metrics, {
        allowMissingPluginsDir: options.allowMissingPluginsDir === true,
        strictPluginManifests: options.strictPluginManifests === true,
        archiveFiles: files,
    });
    const notices = await pluginMetricNotices(files, publicMetrics);

    const planned = [];
    for (const file of files) {
        const text = await readParsedFile(file);
        const pluginId = pluginIdFromRelative(file.rel);
        const allowed = pluginId ? publicMetrics.get(pluginId) ?? null : null;
        let serialCount = 0;
        let droppedMetrics = 0;
        let droppedLines = 0;
        let repaired = 0;
        let invalid = 0;
        let nextText = text;
        let nextValue = null;

        if (file.rel.toLowerCase().endsWith(".jsonl")) {
            const parsed = parseJsonl(text);
            repaired = parsed.repaired;
            invalid = parsed.invalid;
            const kept = [];
            let changed = repaired > 0 || invalid > 0;
            for (const row of parsed.rows) {
                const replaced = replaceSerials(row.value, aliases);
                serialCount += replaced.count;
                let value = replaced.value;
                if (isHouseholdTarget(file.rel)) {
                    const household = cleanHouseholdValue(value, allowed);
                    value = household.value;
                    droppedMetrics += household.dropped;
                    const metrics = isPlainObject(value) ? value.metrics : null;
                    if (isPlainObject(metrics) && Object.keys(metrics).length === 0) {
                        droppedLines += 1;
                        changed = true;
                        continue;
                    }
                }
                if (!sameJson(value, row.value) || row.repaired) {
                    changed = true;
                    kept.push(JSON.stringify(value));
                } else {
                    kept.push(row.line);
                }
            }
            if (changed) {
                nextText = formatJsonl(kept, text);
            }
        } else {
            const parsed = JSON.parse(text);
            const replaced = replaceSerials(parsed, aliases);
            serialCount = replaced.count;
            let value = replaced.value;
            if (isHouseholdTarget(file.rel)) {
                const household = cleanHouseholdValue(value, allowed);
                value = household.value;
                droppedMetrics = household.dropped;
            }
            nextValue = value;
            if (!sameJson(value, parsed)) {
                nextText = formatJson(value, text);
            }
        }

        planned.push({
            ...file,
            text,
            nextText,
            nextValue,
            serialCount,
            droppedMetrics,
            droppedLines,
            repaired,
            invalid,
        });
    }

    const digests = new Map(planned.map((file) => [file.rel, fileDigest(file.nextText)]));
    for (const file of planned) {
        if (file.rel.toLowerCase().endsWith(".jsonl") || file.nextValue == null) {
            if (!file.rel.toLowerCase().endsWith(".jsonl")) {
                file.nextValue = JSON.parse(file.nextText);
            } else {
                continue;
            }
        }
        const updated = updateChecksums(file.nextValue, digests);
        if (updated.changed > 0) {
            file.nextValue = updated.value;
            file.nextText = formatJson(updated.value, file.text);
            digests.set(file.rel, fileDigest(file.nextText));
        }
    }

    for (const file of planned) {
        for (const [serial, alias] of aliases) {
            if (serial.length < 6 || serial === alias) {
                continue;
            }
            if (textContainsSerial(file.nextText, serial)) {
                throw new Error("archive still contains a device identifier");
            }
        }
    }

    const changes = [];
    for (const file of planned) {
        if (file.nextText === file.text) {
            continue;
        }
        changes.push({
            file: file.rel,
            serials: file.serialCount,
            metrics: file.droppedMetrics,
            lines: file.droppedLines,
            repaired: file.repaired,
            invalid: file.invalid,
        });
    }

    if (write) {
        for (const file of planned) {
            if (file.nextText === file.text) {
                continue;
            }
            await atomicWrite(file.abs, file.nextText, file.stat, preserveMetadata);
        }
    }
    return {changes, notices};
}
