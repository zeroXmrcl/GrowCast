import path from "node:path";
import {PastGrowCards} from "@/components/past-grow-cards";
import {archiveMediaDir, archiveMediaUrl, getArchiveSnapshotFiles, listArchivedGrows} from "@/lib/archives";
import {snapshotFileVersion, snapshotThumbSrc} from "@/lib/snapshot-thumb";

export const dynamic = "force-dynamic";

export default async function GrowsPage() {
    const archives = await listArchivedGrows();

    if (archives.length === 0) {
        return (
            <main className="flex flex-1 flex-col py-8 text-zinc-900 dark:text-zinc-100">
                <h1 className="text-3xl font-bold tracking-tight">Past Grows</h1>
                <p className="mt-3 max-w-2xl text-zinc-600 dark:text-zinc-300">
                    No grows have been archived yet. Once a grow is completed, it shows up
                    here with the details, plugin data, snapshots and timelapse from that run.
                </p>
            </main>
        );
    }

    const cards = await Promise.all(
        archives.map(async (archive) => {
            const snapshotFiles = await getArchiveSnapshotFiles(archive.archiveId);
            const newest = snapshotFiles[0];
            const version = newest
                ? await snapshotFileVersion(path.join(archiveMediaDir(archive.archiveId, "snapshots"), newest))
                : undefined;
            return {
                archiveId: archive.archiveId,
                name: archive.grow.name,
                subtitle: [archive.grow.plant, archive.grow.details.strain].filter(Boolean).join(" • "),
                harvestedAt: archive.completion.harvestedAt,
                seededAt: archive.grow.details.seededAt,
                yieldGrams: archive.completion.dryWeightGrams ?? archive.completion.yieldGrams,
                snapshotCount: archive.media.snapshotCount,
                thumbnailUrl: newest
                    ? snapshotThumbSrc(archiveMediaUrl(archive.archiveId, "snapshots", newest), version)
                    : null,
            };
        }),
    );

    return (
        <main className="flex flex-1 flex-col gap-8 py-8 text-zinc-900 dark:text-zinc-100">
            <div>
                <h1 className="text-3xl font-bold tracking-tight">Past Grows</h1>
                <p className="mt-2 text-zinc-600 dark:text-zinc-300">
                    {cards.length} completed {cards.length === 1 ? "grow" : "grows"}
                </p>
            </div>
            <PastGrowCards cards={cards} />
        </main>
    );
}
