import Link from "next/link";
import {formatDateDisplay, formatGrams, growDurationDays} from "@/app/(site)/grows/format";
import {WORKSPACE_BOARD_CLASS, WORKSPACE_PAD} from "@/lib/workspace";

export type PastGrowCard = {
    archiveId: string;
    name: string;
    subtitle: string;
    harvestedAt: string;
    seededAt: string;
    yieldGrams: number | null;
    snapshotCount: number;
    thumbnailUrl: string | null;
};

export function PastGrowCards({cards}: {cards: PastGrowCard[]}) {
    return (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((card) => {
                const duration = growDurationDays(card.seededAt, card.harvestedAt);
                const dry = formatGrams(card.yieldGrams);
                return (
                    <article key={card.archiveId} className={WORKSPACE_BOARD_CLASS}>
                        <Link href={`/grows/${card.archiveId}`} className="block">
                            <div className="aspect-video w-full overflow-hidden bg-zinc-100 dark:bg-zinc-900">
                                {card.thumbnailUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                        src={card.thumbnailUrl}
                                        alt={card.name}
                                        className="h-full w-full object-cover"
                                        loading="lazy"
                                    />
                                ) : (
                                    <div className="flex h-full w-full items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
                                        No snapshots
                                    </div>
                                )}
                            </div>
                        </Link>
                        <div className={WORKSPACE_PAD}>
                            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                                <Link href={`/grows/${card.archiveId}`}>{card.name}</Link>
                            </h2>
                            {card.subtitle ? (
                                <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
                                    {card.subtitle}
                                </p>
                            ) : null}
                            <dl className="mt-3 space-y-1.5 text-sm">
                                <div className="flex justify-between gap-3">
                                    <dt className="text-zinc-500 dark:text-zinc-400">Harvested</dt>
                                    <dd className="text-right text-zinc-900 dark:text-zinc-100">
                                        {formatDateDisplay(card.harvestedAt)}
                                    </dd>
                                </div>
                                {duration !== null ? (
                                    <div className="flex justify-between gap-3">
                                        <dt className="text-zinc-500 dark:text-zinc-400">Duration</dt>
                                        <dd className="text-right text-zinc-900 dark:text-zinc-100">
                                            {duration} days
                                        </dd>
                                    </div>
                                ) : null}
                                {dry ? (
                                    <div className="flex justify-between gap-3 pt-1">
                                        <dt className="text-zinc-500 dark:text-zinc-400">Dry weight</dt>
                                        <dd className="text-right text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {dry}
                                        </dd>
                                    </div>
                                ) : null}
                                <div className="flex justify-between gap-3">
                                    <dt className="text-zinc-500 dark:text-zinc-400">Snapshots</dt>
                                    <dd className="text-right text-zinc-900 dark:text-zinc-100">
                                        {card.snapshotCount}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </article>
                );
            })}
        </div>
    );
}
