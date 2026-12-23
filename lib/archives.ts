import {randomBytes} from "node:crypto";
import {copyFile, cp, mkdir, readdir, readFile, rename, rm, unlink, writeFile} from "node:fs/promises";
import {cleanArchiveDirectory} from "@/lib/archive-fields.mjs";
import {atomicWriteFile} from "@/lib/atomic-file";
import path from "node:path";
import {withGrowWriteLock} from "@/lib/grow-write-lock";
import {asBoolean, asNumber, asString, isRecord} from "@/lib/coerce";
import {growcastDataDir} from "@/lib/data-paths";
import {
    getCurrentGrow,
    normalizeGrowRecord,
    replaceCurrentGrow,
    type GrowRecord,
} from "@/lib/db";
import {isDateOnly, todayDateOnly} from "@/lib/date-only";
import {pathExists} from "@/lib/path-exists";
import {deleteSnapshotThumbs} from "@/lib/snapshot-thumb";
import {mediaCollectionDir} from "@/lib/media-library";
import {normalizePluginGrowArchives} from "@/lib/plugins/archive-contract";
import {
    collectPluginMediaSources,
    runPluginGrowArchived,
    runPluginGrowReset,
} from "@/lib/plugins/hooks";
import {isPluginId} from "@/lib/plugins/ids";
import {pluginDataDir, pluginsRoot} from "@/lib/plugins/paths";
import type {PluginGrowArchive} from "@/lib/plugins/types";
import {AiSummaryCopyError, resetAiSummaryCurrentLocked, stageAiSummaryArchive} from "@/lib/ai-summary/archive";
import {logAiSummary} from "@/lib/ai-summary/log";
import {sanitizeError} from "@/lib/logging/redact";
import {
    IMAGE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    isSafeMediaFilename,
} from "@/lib/safe-media-filename";

export type ArchiveCompletion = {
    harvestedAt: string;
    /** @deprecated Use dryWeightGrams. Kept so existing archives keep working. */
    yieldGrams: number | null;
    wetWeightGrams: number | null;
    dryWeightGrams: number | null;
    dryingDays: number | null;
    /** Whole-number rating from 1 (poor) to 5 (excellent). */
    rating: number | null;
    finalNotes: string;
};

export type ArchivedGrowMedia = {
    snapshotCount: number;
    hasTimelapse: boolean;
    pictureCount: number;
    harvestCount: number;
};

export type ArchivedGrow = {
    archiveId: string;
    archivedAt: string;
    completion: ArchiveCompletion;
    media: ArchivedGrowMedia;
    grow: GrowRecord;
    pluginArchives: PluginGrowArchive[];
};

export type HarvestPhotoUpload = {
    bytes: Buffer;
    extension: "webp" | "jpeg" | "png";
};

export type CompleteGrowInput = {
    harvestedAt: string;
    yieldGrams: number | null;
    wetWeightGrams?: number | null;
    dryWeightGrams?: number | null;
    dryingDays?: number | null;
    rating?: number | null;
    finalNotes: string;
    expectedGrowId?: string;
    /** Installed plugins to archive. Omit to archive every candidate. */
    pluginIds?: string[];
    /** Per-plugin dataset ids. Omit to archive each plugin's default-on datasets. */
    pluginDatasets?: Record<string, string[]>;
    harvestPhotos?: HarvestPhotoUpload[];
};

export type CompleteGrowWarning = "media_cleanup_failed" | "reset_failed" | "reset_retried";

export type CompleteGrowResult =
    | {ok: true; archive: ArchivedGrow; warning?: CompleteGrowWarning}
    | {ok: false; error: string};

export const ARCHIVE_MEDIA_KINDS = ["snapshots", "timelapse", "pictures", "harvest"] as const;
export type ArchiveMediaKind = (typeof ARCHIVE_MEDIA_KINDS)[number];

export function isArchiveMediaKind(value: string): value is ArchiveMediaKind {
    return (ARCHIVE_MEDIA_KINDS as readonly string[]).includes(value);
}

/** Source directories the completed grow's media is copied from (overridable for tests). */
export type ArchiveMediaSources = {
    snapshotsDir: string;
    timelapseDir: string;
    picturesDir: string;
};

const ARCHIVE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function archivesDir(): string {
    return path.join(growcastDataDir(), "archives");
}

export function isValidArchiveId(value: string): boolean {
    return ARCHIVE_ID_PATTERN.test(value);
}

export function archiveMediaDir(archiveId: string, kind: ArchiveMediaKind): string {
    return path.join(archivesDir(), archiveId, kind);
}

function archiveGrowFile(archiveId: string): string {
    return path.join(archivesDir(), archiveId, "grow.json");
}

function archiveSelection(input: Pick<CompleteGrowInput, "pluginIds" | "pluginDatasets">) {
    return {
        ...(input.pluginIds !== undefined ? {pluginIds: input.pluginIds} : {}),
        ...(input.pluginDatasets !== undefined ? {pluginDatasets: input.pluginDatasets} : {}),
    };
}

async function defaultMediaSources(
    selection?: ReturnType<typeof archiveSelection>,
): Promise<ArchiveMediaSources> {
    const plugin = await collectPluginMediaSources(selection);
    return {
        snapshotsDir: plugin.snapshotsDir ?? "",
        timelapseDir: plugin.timelapseDir ?? "",
        picturesDir: mediaCollectionDir("dashboard"),
    };
}

function slugify(value: string): string {
    const slug = value
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/, "");
    return slug || "grow";
}

export function archiveMediaUrl(
    archiveId: string,
    kind: ArchiveMediaKind,
    filename: string,
): string {
    return `/api/archives/${archiveId}/${kind}/${encodeURIComponent(filename)}`;
}

function optionalGrams(value: number | null | undefined): number | null {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function optionalDays(value: number | null | undefined): number | null {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function optionalRating(value: number | null | undefined): number | null {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5
        ? value
        : null;
}

function normalizeCompletion(
    input: {
        harvestedAt: string;
        yieldGrams?: number | null;
        wetWeightGrams?: number | null;
        dryWeightGrams?: number | null;
        dryingDays?: number | null;
        rating?: number | null;
        finalNotes: string;
    },
    fallbackHarvestedAt: string,
): ArchiveCompletion {
    const dry = optionalGrams(input.dryWeightGrams) ?? optionalGrams(input.yieldGrams);
    return {
        harvestedAt: isDateOnly(input.harvestedAt) ? input.harvestedAt : fallbackHarvestedAt,
        yieldGrams: dry,
        wetWeightGrams: optionalGrams(input.wetWeightGrams),
        dryWeightGrams: dry,
        dryingDays: optionalDays(input.dryingDays),
        rating: optionalRating(input.rating),
        finalNotes: input.finalNotes.trim(),
    };
}

async function reserveArchiveId(growName: string): Promise<string> {
    const base = `${todayDateOnly()}-${slugify(growName)}`;
    let candidate = base;
    let suffix = 2;
    while (await pathExists(path.join(archivesDir(), candidate))) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
    }
    return candidate;
}

async function listFilesByExtension(dir: string, extensions: Set<string>): Promise<string[]> {
    if (!dir) {
        return [];
    }
    try {
        const entries = await readdir(dir, {withFileTypes: true});
        return entries
            .filter((entry) => entry.isFile())
            .map((entry) => entry.name)
            .filter((name) => extensions.has(path.extname(name).toLowerCase()))
            .filter((name) => !name.toLowerCase().includes(".partial"));
    } catch {
        return [];
    }
}

async function copyFiles(
    sourceDir: string,
    fileNames: string[],
    destinationDir: string,
): Promise<void> {
    for (const name of fileNames) {
        await copyFile(path.join(sourceDir, name), path.join(destinationDir, name));
    }
}

async function deleteFiles(sourceDir: string, fileNames: string[]): Promise<void> {
    await Promise.all(
        fileNames.map(async (name) => {
            try {
                await unlink(path.join(sourceDir, name));
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                    throw error;
                }
            }
        }),
    );
}

function nextGrowId(currentId: string): string {
    const match = /^(.*?)(\d+)$/.exec(currentId);
    if (match) {
        const [, prefix, digits] = match;
        const next = String(Number(digits) + 1).padStart(digits.length, "0");
        return `${prefix}${next}`;
    }
    return `grow-${Date.now()}`;
}

/** Fresh grow for the next run: identity/lifecycle cleared, infra (stream, socials, setup, climate) kept. */
function buildNextGrow(previous: GrowRecord): GrowRecord {
    return {
        ...previous,
        id: nextGrowId(previous.id),
        name: "New Grow",
        details: {
            ...previous.details,
            strain: "",
            stage: "Seed",
            seededAt: todayDateOnly(),
            notes: "",
            updatedAt: new Date().toISOString(),
        },
        status: {
            health: "Healthy",
            estimatedHarvestDate: "",
            notes: "",
        },
    };
}

function normalizeArchivedGrow(raw: unknown, archiveId: string): ArchivedGrow | null {
    if (!isRecord(raw)) {
        return null;
    }

    const completion = isRecord(raw.completion) ? raw.completion : {};
    const media = isRecord(raw.media) ? raw.media : {};
    const rawYield = completion.yieldGrams;
    const yieldGrams =
        typeof rawYield === "number" && Number.isFinite(rawYield) ? rawYield : null;
    const dryWeightGrams = optionalGrams(completion.dryWeightGrams as number | null) ?? yieldGrams;
    const wetWeightGrams = optionalGrams(completion.wetWeightGrams as number | null);

    return {
        archiveId,
        archivedAt: asString(raw.archivedAt),
        completion: {
            harvestedAt: asString(completion.harvestedAt),
            yieldGrams: dryWeightGrams,
            wetWeightGrams,
            dryWeightGrams,
            dryingDays: optionalDays(completion.dryingDays as number | null),
            rating: optionalRating(completion.rating as number | null),
            finalNotes: asString(completion.finalNotes),
        },
        media: {
            snapshotCount: asNumber(media.snapshotCount, 0),
            hasTimelapse: asBoolean(media.hasTimelapse, false),
            pictureCount: asNumber(media.pictureCount, 0),
            harvestCount: asNumber(media.harvestCount, 0),
        },
        grow: normalizeGrowRecord(raw.grow),
        pluginArchives: normalizePluginGrowArchives(raw.pluginArchives),
    };
}

async function readArchivedGrow(archiveId: string): Promise<ArchivedGrow | null> {
    try {
        const content = await readFile(archiveGrowFile(archiveId), "utf8");
        return normalizeArchivedGrow(JSON.parse(content), archiveId);
    } catch {
        return null;
    }
}

export async function getArchivedGrow(archiveId: string): Promise<ArchivedGrow | null> {
    if (!isValidArchiveId(archiveId)) {
        return null;
    }
    return readArchivedGrow(archiveId);
}

export async function listArchivedGrows(): Promise<ArchivedGrow[]> {
    let entries;
    try {
        entries = await readdir(archivesDir(), {withFileTypes: true});
    } catch {
        return [];
    }

    const records = await Promise.all(
        entries
            .filter((entry) => entry.isDirectory() && isValidArchiveId(entry.name))
            .map((entry) => readArchivedGrow(entry.name)),
    );

    return records
        .filter((record): record is ArchivedGrow => record !== null)
        .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export async function getArchiveSnapshotFiles(archiveId: string): Promise<string[]> {
    if (!isValidArchiveId(archiveId)) {
        return [];
    }
    const files = await listFilesByExtension(
        archiveMediaDir(archiveId, "snapshots"),
        IMAGE_EXTENSIONS,
    );
    return files.sort((a, b) => b.localeCompare(a, undefined, {numeric: true}));
}

export async function getArchivePictureFiles(archiveId: string): Promise<string[]> {
    if (!isValidArchiveId(archiveId)) {
        return [];
    }
    const files = await listFilesByExtension(
        archiveMediaDir(archiveId, "pictures"),
        IMAGE_EXTENSIONS,
    );
    return files.sort((a, b) =>
        a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"}),
    );
}

export async function getArchiveHarvestFiles(archiveId: string): Promise<string[]> {
    if (!isValidArchiveId(archiveId)) {
        return [];
    }
    const files = await listFilesByExtension(
        archiveMediaDir(archiveId, "harvest"),
        IMAGE_EXTENSIONS,
    );
    return files.sort((a, b) =>
        a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"}),
    );
}

export async function getArchiveTimelapseFile(archiveId: string): Promise<string | null> {
    if (!isValidArchiveId(archiveId)) {
        return null;
    }
    const files = await listFilesByExtension(
        archiveMediaDir(archiveId, "timelapse"),
        VIDEO_EXTENSIONS,
    );
    files.sort((a, b) => b.localeCompare(a, undefined, {numeric: true}));
    return files[0] ?? null;
}

/**
 * Freeze the current grow into data/archives/<archiveId>/ and reset the current grow.
 * Media is copied into a hidden staging dir, grow.json is written last, then the
 * dir is renamed onto the public id. Sources are deleted only after the current
 * grow reset succeeds. Failed attempts stay invisible to listArchivedGrows.
 */
export type ResetLiveGrow = (grow: GrowRecord) => Promise<void>;

export async function completeCurrentGrow(
    input: CompleteGrowInput,
    sources?: ArchiveMediaSources,
    resetLiveGrow?: ResetLiveGrow,
): Promise<CompleteGrowResult> {
    const resolved = sources ?? await defaultMediaSources(archiveSelection(input));
    return withGrowWriteLock(() => completeCurrentGrowUnlocked(input, resolved, resetLiveGrow));
}

async function removeLiveMedia(sources: ArchiveMediaSources): Promise<void> {
    const snapshotFiles = await listFilesByExtension(sources.snapshotsDir, IMAGE_EXTENSIONS);
    const timelapseFiles = await listFilesByExtension(sources.timelapseDir, VIDEO_EXTENSIONS);
    const pictureFiles = await listFilesByExtension(sources.picturesDir, IMAGE_EXTENSIONS);
    const cleanup = await Promise.allSettled([
        deleteFiles(sources.snapshotsDir, snapshotFiles),
        deleteSnapshotThumbs(sources.snapshotsDir, snapshotFiles),
        deleteFiles(sources.timelapseDir, timelapseFiles),
        deleteFiles(sources.picturesDir, pictureFiles),
    ]);
    if (cleanup.some((entry) => entry.status === "rejected")) {
        throw new Error("media_cleanup_failed");
    }
}

async function writeHarvestPhotos(
    stagingRoot: string,
    photos: HarvestPhotoUpload[] | undefined,
): Promise<number> {
    const dir = path.join(stagingRoot, "harvest");
    await mkdir(dir, {recursive: true});
    if (!photos || photos.length === 0) {
        return 0;
    }
    let count = 0;
    for (const photo of photos) {
        const name = `harvest-${randomBytes(6).toString("hex")}.${photo.extension}`;
        await writeFile(path.join(dir, name), photo.bytes);
        count += 1;
    }
    return count;
}

async function retryLiveReset(
    already: ArchivedGrow,
    grow: GrowRecord,
    sources: ArchiveMediaSources,
    resetLiveGrow?: ResetLiveGrow,
    selection?: ReturnType<typeof archiveSelection>,
): Promise<CompleteGrowResult> {
    const reset = resetLiveGrow ?? ((current: GrowRecord) => replaceCurrentGrow(buildNextGrow(current)));
    try {
        await reset(grow);
    } catch {
        return {ok: true, archive: already, warning: "reset_failed"};
    }
    try {
        await runPluginGrowReset(selection);
    } catch {
        /* plugin reset is best-effort after archive */
    }
    try {
        await resetAiSummaryCurrentLocked();
    } catch (error) {
        logAiSummary("ai_summary_reset_failed", {err: sanitizeError(error)});
    }
    try {
        await removeLiveMedia(sources);
    } catch {
        return {ok: true, archive: already, warning: "media_cleanup_failed"};
    }
    return {ok: true, archive: already, warning: "reset_retried"};
}

async function completeCurrentGrowUnlocked(
    input: CompleteGrowInput,
    sources: ArchiveMediaSources,
    resetLiveGrow?: ResetLiveGrow,
): Promise<CompleteGrowResult> {
    const grow = await getCurrentGrow();
    if (!input.expectedGrowId || input.expectedGrowId !== grow.id) {
        return {ok: false, error: "stale_grow"};
    }
    const already = await findArchiveForGrowId(grow.id);
    if (already) {
        return retryLiveReset(already, grow, sources, resetLiveGrow, archiveSelection(input));
    }

    const archiveId = await reserveArchiveId(grow.name);
    const stagingRoot = path.join(
        archivesDir(),
        `.tmp-${archiveId}.${process.pid}.${randomBytes(8).toString("hex")}`,
    );
    const destinationRoot = path.join(archivesDir(), archiveId);

    try {
        const snapshotFiles = await listFilesByExtension(sources.snapshotsDir, IMAGE_EXTENSIONS);
        const timelapseFiles = await listFilesByExtension(sources.timelapseDir, VIDEO_EXTENSIONS);
        const pictureFiles = await listFilesByExtension(sources.picturesDir, IMAGE_EXTENSIONS);

        const completion = normalizeCompletion(input, todayDateOnly());
        const archive: ArchivedGrow = {
            archiveId,
            archivedAt: new Date().toISOString(),
            completion,
            media: {
                snapshotCount: snapshotFiles.length,
                hasTimelapse: timelapseFiles.length > 0,
                pictureCount: pictureFiles.length,
                harvestCount: 0,
            },
            grow,
            pluginArchives: [],
        };

        for (const kind of ARCHIVE_MEDIA_KINDS) {
            await mkdir(path.join(stagingRoot, kind), {recursive: true});
        }

        await copyFiles(sources.snapshotsDir, snapshotFiles, path.join(stagingRoot, "snapshots"));
        await copyFiles(sources.timelapseDir, timelapseFiles, path.join(stagingRoot, "timelapse"));
        await copyFiles(sources.picturesDir, pictureFiles, path.join(stagingRoot, "pictures"));
        archive.media.harvestCount = await writeHarvestPhotos(stagingRoot, input.harvestPhotos);
        archive.pluginArchives = await runPluginGrowArchived({
            archiveId,
            destDir: stagingRoot,
            growId: grow.id,
            seededAt: grow.details.seededAt,
            harvestedAt: completion.harvestedAt,
            archivedAt: archive.archivedAt,
        }, archiveSelection(input));
        await stageAiSummaryArchive(stagingRoot, grow.id, archive.archivedAt, grow.details.seededAt);
        await atomicWriteFile(
            path.join(stagingRoot, "grow.json"),
            JSON.stringify(archive, null, 2),
        );
        await cleanArchiveDirectory(stagingRoot, {
            write: true,
            pluginsDir: pluginsRoot(),
            allowMissingPluginsDir: true,
            strictPluginManifests: true,
        });
        await rename(stagingRoot, destinationRoot);
        const reset = resetLiveGrow ?? ((current: GrowRecord) => replaceCurrentGrow(buildNextGrow(current)));
        try {
            await reset(grow);
        } catch {
            return {ok: true, archive, warning: "reset_failed"};
        }
        try {
            await runPluginGrowReset(archiveSelection(input));
        } catch {
            /* plugin reset is best-effort after archive */
        }
        try {
            await resetAiSummaryCurrentLocked();
        } catch (error) {
            logAiSummary("ai_summary_reset_failed", {err: sanitizeError(error)});
        }

        const cleanup = await Promise.allSettled([
            deleteFiles(sources.snapshotsDir, snapshotFiles),
            deleteSnapshotThumbs(sources.snapshotsDir, snapshotFiles),
            deleteFiles(sources.timelapseDir, timelapseFiles),
            deleteFiles(sources.picturesDir, pictureFiles),
        ]);
        if (cleanup.some((entry) => entry.status === "rejected")) {
            return {ok: true, archive, warning: "media_cleanup_failed"};
        }

        return {ok: true, archive};
    } catch (error) {
        await rm(stagingRoot, {recursive: true, force: true}).catch(() => undefined);
        return {
            ok: false,
            error:
                error instanceof AiSummaryCopyError
                    ? "ai_summary_copy_failed"
                    : error instanceof Error
                      ? error.message
                      : String(error),
        };
    }
}

async function findArchiveForGrowId(growId: string): Promise<ArchivedGrow | null> {
    if (!growId) {
        return null;
    }
    const archives = await listArchivedGrows();
    return archives.find((entry) => entry.grow.id === growId) ?? null;
}

/** Editable subset of an archived grow; everything else stays frozen. */
export type ArchiveEditInput = {
    name: string;
    plant: string;
    strain: string;
    seededAt: string;
    harvestedAt: string;
    yieldGrams: number | null;
    wetWeightGrams?: number | null;
    dryWeightGrams?: number | null;
    dryingDays?: number | null;
    rating?: number | null;
    finalNotes: string;
};

export type UpdateArchivedGrowResult =
    | {ok: true; archive: ArchivedGrow}
    | {ok: false; error: "not_found" | "update_failed"};

export async function updateArchivedGrow(
    archiveId: string,
    edits: ArchiveEditInput,
): Promise<UpdateArchivedGrowResult> {
    const existing = await getArchivedGrow(archiveId);
    if (!existing) {
        return {ok: false, error: "not_found"};
    }

    // The archiveId (and its name-based slug) stays stable so public URLs keep working.
    const next: ArchivedGrow = {
        ...existing,
        completion: normalizeCompletion({
            harvestedAt: edits.harvestedAt,
            yieldGrams: edits.yieldGrams,
            wetWeightGrams: edits.wetWeightGrams,
            dryWeightGrams: edits.dryWeightGrams,
            dryingDays: edits.dryingDays,
            rating: edits.rating,
            finalNotes: edits.finalNotes,
        }, existing.completion.harvestedAt),
        grow: {
            ...existing.grow,
            name: edits.name.trim() || existing.grow.name,
            plant: edits.plant.trim(),
            details: {
                ...existing.grow.details,
                strain: edits.strain.trim(),
                seededAt: isDateOnly(edits.seededAt)
                    ? edits.seededAt
                    : existing.grow.details.seededAt,
            },
        },
    };

    try {
        await atomicWriteFile(archiveGrowFile(archiveId), JSON.stringify(next, null, 2));
        return {ok: true, archive: next};
    } catch {
        return {ok: false, error: "update_failed"};
    }
}

async function recountArchiveMedia(archiveId: string): Promise<ArchivedGrowMedia> {
    const [snapshots, pictures, harvest, videos] = await Promise.all([
        listFilesByExtension(archiveMediaDir(archiveId, "snapshots"), IMAGE_EXTENSIONS),
        listFilesByExtension(archiveMediaDir(archiveId, "pictures"), IMAGE_EXTENSIONS),
        listFilesByExtension(archiveMediaDir(archiveId, "harvest"), IMAGE_EXTENSIONS),
        listFilesByExtension(archiveMediaDir(archiveId, "timelapse"), VIDEO_EXTENSIONS),
    ]);

    return {
        snapshotCount: snapshots.length,
        pictureCount: pictures.length,
        harvestCount: harvest.length,
        hasTimelapse: videos.length > 0,
    };
}

export type DeleteArchiveMediaResult =
    | {ok: true; deleted: number; media: ArchivedGrowMedia}
    | {ok: false; error: "not_found" | "invalid_request" | "delete_failed"};

export async function deleteArchiveMediaFiles(
    archiveId: string,
    kind: ArchiveMediaKind,
    filenames: string[],
): Promise<DeleteArchiveMediaResult> {
    if (!isValidArchiveId(archiveId) || filenames.length === 0) {
        return {ok: false, error: "invalid_request"};
    }

    const allowedExtensions = kind === "timelapse" ? VIDEO_EXTENSIONS : IMAGE_EXTENSIONS;
    const dir = path.resolve(archiveMediaDir(archiveId, kind));

    for (const name of filenames) {
        if (!isSafeMediaFilename(name, allowedExtensions)) {
            return {ok: false, error: "invalid_request"};
        }
        if (path.dirname(path.resolve(dir, name)) !== dir) {
            return {ok: false, error: "invalid_request"};
        }
    }

    const existing = await getArchivedGrow(archiveId);
    if (!existing) {
        return {ok: false, error: "not_found"};
    }

    let deleted = 0;
    try {
        for (const name of filenames) {
            try {
                await unlink(path.resolve(dir, name));
                deleted += 1;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                    throw error;
                }
            }
        }
        if (kind === "snapshots") {
            await deleteSnapshotThumbs(dir, filenames);
        }

        const media = await recountArchiveMedia(archiveId);
        const next: ArchivedGrow = {...existing, media};
        await atomicWriteFile(archiveGrowFile(archiveId), JSON.stringify(next, null, 2));

        return {ok: true, deleted, media};
    } catch {
        return {ok: false, error: "delete_failed"};
    }
}

export type DeleteArchivedGrowResult =
    | {ok: true}
    | {ok: false; error: "not_found" | "delete_failed"};

export async function deleteArchivedGrow(archiveId: string): Promise<DeleteArchivedGrowResult> {
    if (!isValidArchiveId(archiveId)) {
        return {ok: false, error: "not_found"};
    }

    const dir = path.join(archivesDir(), archiveId);
    if (!(await pathExists(dir))) {
        return {ok: false, error: "not_found"};
    }

    try {
        await rm(dir, {recursive: true, force: true});
        return {ok: true};
    } catch {
        return {ok: false, error: "delete_failed"};
    }
}

export type ReopenArchivedGrowResult =
    | {ok: true; grow: GrowRecord}
    | {ok: false; error: "not_found" | "reopen_failed"};

async function copyDirFiles(
    sourceDir: string,
    destinationDir: string,
    extensions: Set<string>,
): Promise<void> {
    if (!destinationDir) {
        return;
    }
    const names = await listFilesByExtension(sourceDir, extensions);
    if (names.length === 0) {
        return;
    }
    await mkdir(destinationDir, {recursive: true});
    await copyFiles(sourceDir, names, destinationDir);
}

async function restorePluginArchiveFiles(archiveId: string): Promise<void> {
    const sourceRoot = path.join(archivesDir(), archiveId, "plugins");
    let entries;
    try {
        entries = await readdir(sourceRoot, {withFileTypes: true});
    } catch {
        return;
    }
    for (const entry of entries) {
        if (!entry.isDirectory() || !isPluginId(entry.name)) {
            continue;
        }
        await cp(path.join(sourceRoot, entry.name), pluginDataDir(entry.name), {
            recursive: true,
            force: true,
        });
    }
}

async function reopenArchivedGrowUnlocked(archiveId: string): Promise<ReopenArchivedGrowResult> {
    const archive = await getArchivedGrow(archiveId);
    if (!archive) {
        return {ok: false, error: "not_found"};
    }
    try {
        await replaceCurrentGrow(archive.grow);
        const live = await collectPluginMediaSources();
        await copyDirFiles(
            archiveMediaDir(archiveId, "snapshots"),
            live.snapshotsDir ?? "",
            IMAGE_EXTENSIONS,
        );
        await copyDirFiles(
            archiveMediaDir(archiveId, "timelapse"),
            live.timelapseDir ?? "",
            VIDEO_EXTENSIONS,
        );
        await copyDirFiles(
            archiveMediaDir(archiveId, "pictures"),
            mediaCollectionDir("dashboard"),
            IMAGE_EXTENSIONS,
        );
        await restorePluginArchiveFiles(archiveId);
        return {ok: true, grow: archive.grow};
    } catch {
        return {ok: false, error: "reopen_failed"};
    }
}

export async function reopenArchivedGrow(archiveId: string): Promise<ReopenArchivedGrowResult> {
    if (!isValidArchiveId(archiveId)) {
        return {ok: false, error: "not_found"};
    }
    return withGrowWriteLock(() => reopenArchivedGrowUnlocked(archiveId));
}
