import {ArchiveBoard, ArchiveInfoRow, ArchivePanel} from "@/components/archive-board";
import {
    formatDateDisplay,
    formatDryingDays,
    formatGrams,
    formatRating,
    growDurationDays,
} from "@/app/(site)/grows/format";
import type {ArchivedGrow} from "@/lib/archives";
import {WORKSPACE_HAIRLINE, WORKSPACE_PAD} from "@/lib/workspace";
import ReactMarkdown from "react-markdown";
import {markdownUrlTransform} from "@/lib/url-policy";

function getHealthColor(health: string): string {
    switch (health.toLowerCase()) {
        case "healthy":
            return "text-emerald-600 dark:text-emerald-400";
        case "warning":
            return "text-amber-600 dark:text-amber-400";
        case "critical":
            return "text-red-600 dark:text-red-400";
        default:
            return "text-zinc-900 dark:text-zinc-100";
    }
}

function dayNightValue(day: number, night: number, unit: string): string | null {
    const hasDay = day !== 0;
    const hasNight = night !== 0;
    if (!hasDay && !hasNight) {
        return null;
    }
    if (hasDay && hasNight) {
        return `${day} / ${night}${unit}`;
    }
    return `${hasDay ? day : night}${unit}`;
}

export function PastGrowSummary({archive}: {archive: ArchivedGrow}) {
    const {grow, completion} = archive;
    const duration = growDurationDays(grow.details.seededAt, completion.harvestedAt);
    const temperature = dayNightValue(
        grow.climate.temperatureDay,
        grow.climate.temperatureNight,
        " C",
    );
    const humidity = dayNightValue(
        grow.climate.humidityDay,
        grow.climate.humidityNight,
        "%",
    );
    const wet = formatGrams(completion.wetWeightGrams);
    const dry = formatGrams(completion.dryWeightGrams ?? completion.yieldGrams);
    const drying = formatDryingDays(completion.dryingDays);
    const rating = formatRating(completion.rating);

    return (
        <ArchiveBoard>
            {dry ? (
                <div className={`${WORKSPACE_PAD} border-b ${WORKSPACE_HAIRLINE}`}>
                    <p className="text-sm text-zinc-500 dark:text-zinc-400">Harvest yield</p>
                    <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-100">
                        {dry}
                    </p>
                    <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">Dry weight</p>
                    {wet ? (
                        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Wet weight {wet}</p>
                    ) : null}
                </div>
            ) : null}
            <div className="grid lg:grid-cols-2">
                <ArchivePanel title="Details" split>
                    <dl className="space-y-3 text-sm">
                        {grow.plant ? <ArchiveInfoRow label="Plant" value={grow.plant} /> : null}
                        {grow.details.strain ? (
                            <ArchiveInfoRow label="Strain" value={grow.details.strain} />
                        ) : null}
                        {grow.plantAmount !== 0 ? (
                            <ArchiveInfoRow label="Plant count" value={String(grow.plantAmount)} />
                        ) : null}
                        {grow.growSetup.growingMedium ? (
                            <ArchiveInfoRow label="Growing medium" value={grow.growSetup.growingMedium} />
                        ) : null}
                        {grow.growSetup.potSizeLiters !== 0 ? (
                            <ArchiveInfoRow label="Pot size" value={`${grow.growSetup.potSizeLiters} L`} />
                        ) : null}
                        {grow.details.lightSchedule ? (
                            <ArchiveInfoRow label="Light schedule" value={grow.details.lightSchedule} />
                        ) : null}
                        {temperature ? (
                            <ArchiveInfoRow label="Temperature (D/N)" value={temperature} />
                        ) : null}
                        {humidity ? <ArchiveInfoRow label="Humidity (D/N)" value={humidity} /> : null}
                    </dl>
                    {grow.details.notes ? (
                        <div className={`mt-5 border-t ${WORKSPACE_HAIRLINE} pt-4 text-sm text-zinc-700 dark:text-zinc-300`}>
                            <ReactMarkdown urlTransform={markdownUrlTransform}>
                                {grow.details.notes}
                            </ReactMarkdown>
                        </div>
                    ) : null}
                </ArchivePanel>
                <ArchivePanel title="Harvest">
                    <dl className="space-y-3 text-sm">
                        <ArchiveInfoRow
                            label="Seeded"
                            value={formatDateDisplay(grow.details.seededAt)}
                        />
                        <ArchiveInfoRow
                            label="Harvested"
                            value={formatDateDisplay(completion.harvestedAt)}
                        />
                        {duration !== null ? (
                            <ArchiveInfoRow label="Duration" value={`${duration} days`} />
                        ) : null}
                        {wet ? <ArchiveInfoRow label="Wet weight" value={wet} /> : null}
                        {dry ? <ArchiveInfoRow label="Dry weight" value={dry} /> : null}
                        {drying ? <ArchiveInfoRow label="Drying duration" value={drying} /> : null}
                        {rating ? <ArchiveInfoRow label="Rating" value={rating} /> : null}
                    </dl>
                    {completion.finalNotes ? (
                        <div className={`mt-5 border-t ${WORKSPACE_HAIRLINE} pt-4 text-sm text-zinc-700 dark:text-zinc-300`}>
                            <p className="mb-2 font-medium text-zinc-900 dark:text-zinc-100">Notes</p>
                            <p className="whitespace-pre-wrap">{completion.finalNotes}</p>
                        </div>
                    ) : null}
                </ArchivePanel>
            </div>
            {grow.details.stage || grow.status.health || grow.status.notes ? (
                <div className={`border-t ${WORKSPACE_HAIRLINE} grid lg:grid-cols-2`}>
                        <ArchivePanel title="Status" split>
                            <dl className="space-y-3 text-sm">
                                {grow.details.stage ? (
                                    <ArchiveInfoRow label="Stage" value={grow.details.stage} />
                                ) : null}
                                {grow.status.estimatedHarvestDate ? (
                                    <ArchiveInfoRow
                                        label="Estimated harvest"
                                        value={formatDateDisplay(grow.status.estimatedHarvestDate)}
                                    />
                                ) : null}
                            </dl>
                        </ArchivePanel>
                        <ArchivePanel title="Vitals">
                            <div className="space-y-3 text-sm">
                                <div>
                                    <p className="text-zinc-500 dark:text-zinc-400">Health</p>
                                    <p className={`mt-1 text-lg font-semibold ${getHealthColor(grow.status.health)}`}>
                                        {grow.status.health}
                                    </p>
                                </div>
                                {grow.status.notes ? (
                                    <div>
                                        <p className="text-zinc-500 dark:text-zinc-400">Notes</p>
                                        <p className="mt-1 whitespace-pre-wrap text-zinc-900 dark:text-zinc-100">
                                            {grow.status.notes}
                                        </p>
                                    </div>
                                ) : null}
                            </div>
                        </ArchivePanel>
                </div>
            ) : null}
            {grow.growSetup.setupText?.trim() ? (
                <div className={`border-t ${WORKSPACE_HAIRLINE}`}>
                    <article className={WORKSPACE_PAD}>
                        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">Setup</h2>
                        <div className="whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
                            <ReactMarkdown urlTransform={markdownUrlTransform}>
                                {grow.growSetup.setupText}
                            </ReactMarkdown>
                        </div>
                    </article>
                </div>
            ) : null}
        </ArchiveBoard>
    );
}
