import Link from "next/link";
import {notFound} from "next/navigation";
import {ArchiveBoard} from "@/components/archive-board";
import {ArchivePluginSection, ArchiveWidgetList} from "@/components/archive-widgets";
import {PastGrowSummary} from "@/components/past-grow-summary";
import {getArchivedGrow} from "@/lib/archives";
import {resolveArchiveView} from "@/lib/archive-view";

export const dynamic = "force-dynamic";

export default async function ArchivedGrowPage({
    params,
}: {
    params: Promise<{archiveId: string}>;
}) {
    const {archiveId} = await params;
    const archive = await getArchivedGrow(archiveId);

    if (!archive) {
        notFound();
    }

    const view = await resolveArchiveView(archive);
    const {grow} = archive;
    const subtitle = [grow.plant, grow.details.strain].filter(Boolean).join(" • ");

    return (
        <main className="flex flex-1 flex-col gap-8 py-8 text-zinc-900 dark:text-zinc-100">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Link
                        href="/grows"
                        className="text-sm text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                    >
                        &larr; Past Grows
                    </Link>
                    <h1 className="mt-2 text-3xl font-bold tracking-tight">{grow.name}</h1>
                    {subtitle ? (
                        <p className="mt-1 text-zinc-600 dark:text-zinc-300">{subtitle}</p>
                    ) : null}
                </div>
                <a
                    href={`/api/archives/${archive.archiveId}/export`}
                    className="inline-flex h-10 items-center border border-zinc-200 px-4 text-sm text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600"
                >
                    Download archive
                </a>
            </div>

            <PastGrowSummary archive={archive} />

            {view.pluginSections.map((section) => (
                <ArchiveBoard key={section.pluginId}>
                    <ArchivePluginSection
                        archiveId={archive.archiveId}
                        pluginId={section.pluginId}
                        title={section.title}
                        pluginName={section.pluginName}
                        widgets={section.widgets}
                    />
                </ArchiveBoard>
            ))}

            {view.extraWidgets.length > 0 ? (
                <ArchiveBoard>
                    <ArchiveWidgetList archiveId={archive.archiveId} widgets={view.extraWidgets} />
                </ArchiveBoard>
            ) : null}
        </main>
    );
}
