import Link from "next/link";
import {notFound} from "next/navigation";
import {ArchiveBoard} from "@/components/archive-board";
import {ArchivePluginSection, ArchiveWidgetList} from "@/components/archive-widgets";
import {PastGrowSummary} from "@/components/past-grow-summary";
import {getArchivedGrow, isValidArchiveId} from "@/lib/archives";
import {resolveArchiveView} from "@/lib/archive-view";

export const dynamic = "force-dynamic";

function firstParam(value: string | string[] | undefined): string {
    if (Array.isArray(value)) {
        return value[0] ?? "";
    }
    return value ?? "";
}

export default async function CompareGrowsPage({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const params = await searchParams;
    const a = firstParam(params.a);
    const b = firstParam(params.b);
    if (!isValidArchiveId(a) || !isValidArchiveId(b) || a === b) {
        notFound();
    }
    const [left, right] = await Promise.all([getArchivedGrow(a), getArchivedGrow(b)]);
    if (!left || !right) {
        notFound();
    }
    const [leftView, rightView] = await Promise.all([
        resolveArchiveView(left),
        resolveArchiveView(right),
    ]);

    return (
        <main className="flex flex-1 flex-col gap-8 py-8 text-zinc-900 dark:text-zinc-100">
            <div>
                <Link
                    href="/grows"
                    className="text-sm text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                >
                    &larr; Past Grows
                </Link>
                <h1 className="mt-2 text-3xl font-bold tracking-tight">Compare grows</h1>
                <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                    {left.grow.name} and {right.grow.name}
                </p>
            </div>
            <div className="grid gap-6 xl:grid-cols-2">
                {[leftView, rightView].map((view) => (
                    <div key={view.archive.archiveId} className="flex flex-col gap-6">
                        <div>
                            <Link
                                href={`/grows/${view.archive.archiveId}`}
                                className="text-xl font-semibold text-zinc-900 hover:underline dark:text-zinc-100"
                            >
                                {view.archive.grow.name}
                            </Link>
                        </div>
                        <PastGrowSummary archive={view.archive} />
                        {view.pluginSections.map((section) => (
                            <ArchiveBoard key={section.pluginId}>
                                <ArchivePluginSection
                                    archiveId={view.archive.archiveId}
                                    title={section.title}
                                    pluginName={section.pluginName}
                                    widgets={section.widgets.filter((widget) =>
                                        widget.kind === "stats" || widget.kind === "series" || widget.kind === "note",
                                    )}
                                />
                            </ArchiveBoard>
                        ))}
                        <ArchiveBoard>
                            <ArchiveWidgetList
                                archiveId={view.archive.archiveId}
                                widgets={view.extraWidgets.filter((widget) =>
                                    widget.kind === "stats" || widget.kind === "series" || widget.kind === "ai-days",
                                )}
                            />
                        </ArchiveBoard>
                    </div>
                ))}
            </div>
        </main>
    );
}
