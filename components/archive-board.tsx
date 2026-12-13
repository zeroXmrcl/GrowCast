import type {ReactNode} from "react";
import {
    WORKSPACE_BOARD_CLASS,
    WORKSPACE_PAD,
    WORKSPACE_SPLIT_MID,
    WORKSPACE_TITLE,
} from "@/lib/workspace";

export function ArchiveBoard({
    children,
    className = "",
}: {
    children: ReactNode;
    className?: string;
}) {
    return (
        <section className={`${WORKSPACE_BOARD_CLASS} ${className}`.trim()}>
            {children}
        </section>
    );
}

export function ArchivePanel({
    title,
    children,
    split = false,
}: {
    title?: string;
    children: ReactNode;
    split?: boolean;
}) {
    return (
        <article className={`${WORKSPACE_PAD} ${split ? WORKSPACE_SPLIT_MID : ""}`.trim()}>
            {title ? <h2 className={WORKSPACE_TITLE}>{title}</h2> : null}
            {children}
        </article>
    );
}

export function ArchiveInfoRow({label, value}: {label: string; value: string}) {
    return (
        <div className="flex justify-between gap-3">
            <dt className="text-zinc-500 dark:text-zinc-400">{label}</dt>
            <dd className="text-right text-zinc-900 dark:text-zinc-100">{value}</dd>
        </div>
    );
}
