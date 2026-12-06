"use client";

import Link from "next/link";
import {useMemo, useState} from "react";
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
    const [selected, setSelected] = useState<string[]>([]);
    const href = useMemo(() => {
        if (selected.length !== 2) {
            return null;
        }
        return `/grows/compare?a=${encodeURIComponent(selected[0])}&b=${encodeURIComponent(selected[1])}`;
    }, [selected]);

    function toggle(id: string) {
        setSelected((current) => {
            if (current.includes(id)) {
                return current.filter((item) => item !== id);
            }
            if (current.length >= 2) {
                return [current[1], id];
            }
            return [...current, id];
        });
    }

    return (
        <div className="space-y-6">
            {cards.length >= 2 ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-zinc-500 dark:text-zinc-400">
                        Select two grows to compare them side by side.
                    </p>
                    {href ? (
                        <Link
                            href={href}
                            className="inline-flex h-10 items-center border border-zinc-900 bg-zinc-900 px-4 text-sm font-medium text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                        >
                            Compare selected
                        </Link>
                    ) : (
                        <span className="inline-flex h-10 items-center border border-zinc-200 px-4 text-sm text-zinc-400 dark:border-zinc-800">
                            Compare selected
                        </span>
                    )}
                </div>
            ) : null}
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {cards.map((card) => {
                    const duration = growDurationDays(card.seededAt, card.harvestedAt);
                    const dry = formatGrams(card.yieldGrams);
                    const checked = selected.includes(card.archiveId);
                    return (
                        <article
                            key={card.archiveId}
                            className={`${WORKSPACE_BOARD_CLASS} ${checked ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : ""}`}
                        >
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
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                                            <Link href={`/grows/${card.archiveId}`}>{card.name}</Link>
                                        </h2>
                                        {card.subtitle ? (
                                            <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
                                                {card.subtitle}
                                            </p>
                                        ) : null}
                                    </div>
                                    {cards.length >= 2 ? (
                                        <label className="flex items-center gap-2 text-xs text-zinc-500">
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggle(card.archiveId)}
                                                className="h-4 w-4 accent-zinc-900"
                                            />
                                            Compare
                                        </label>
                                    ) : null}
                                </div>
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
                                        <div className="flex justify-between gap-3">
                                            <dt className="text-zinc-500 dark:text-zinc-400">Dry weight</dt>
                                            <dd className="text-right text-zinc-900 dark:text-zinc-100">{dry}</dd>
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
        </div>
    );
}
