"use client";

import {useState, type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {AdminBand} from "@/app/admin/admin-band";
import {
    AdminButton,
    AdminCheckboxRow,
    AdminField,
    AdminInput,
    AdminNotice,
    AdminSelect,
    AdminTextarea,
} from "@/components/admin/ui";
import type {AdminActionResult} from "@/lib/admin/action-result";
import {adminNoticeRefreshes} from "@/lib/admin/action-result";
import {stripEmptyFileParts} from "@/lib/admin/archive-form-data";
import {publishAdminNotice} from "@/lib/admin/publish-notice";
import {todayDateOnly} from "@/lib/date-only";
import {encodeArchiveDatasetKey} from "@/lib/plugins/archive-datasets";
import type {ArchiveCandidatePlugin} from "@/lib/plugins/hooks";

type CompleteGrowPanelProps = {
    growId: string;
    plugins: ArchiveCandidatePlugin[];
    completeAction: (formData: FormData) => Promise<AdminActionResult>;
};

const ARCHIVE_REQUEST_FAILED =
    "The server did not accept the archive request. Nothing was archived. Reload the page and try again.";

function datasetKeys(plugins: ArchiveCandidatePlugin[]): string[] {
    return plugins.flatMap((plugin) =>
        plugin.datasets.map((dataset) => encodeArchiveDatasetKey(plugin.pluginId, dataset.id)),
    );
}

function defaultIncluded(plugins: ArchiveCandidatePlugin[]): Record<string, boolean> {
    return Object.fromEntries(
        plugins.flatMap((plugin) =>
            plugin.datasets.map((dataset) => [
                encodeArchiveDatasetKey(plugin.pluginId, dataset.id),
                dataset.defaultOn !== false,
            ]),
        ),
    );
}

export function CompleteGrowPanel({growId, plugins, completeAction}: CompleteGrowPanelProps) {
    const router = useRouter();
    const [dialogOpen, setDialogOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [archiveError, setArchiveError] = useState<string | null>(null);
    const [formElement, setFormElement] = useState<HTMLFormElement | null>(null);
    const [included, setIncluded] = useState<Record<string, boolean>>(() => defaultIncluded(plugins));
    const keys = datasetKeys(plugins);
    const selectedCount = keys.filter((key) => included[key] !== false).length;
    const archiveEverything = keys.length === 0 || (keys.length > 0 && selectedCount === keys.length);

    function openDialog(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setFormElement(event.currentTarget);
        setArchiveError(null);
        setDialogOpen(true);
    }

    function setAll(checked: boolean) {
        setIncluded(Object.fromEntries(keys.map((key) => [key, checked])));
    }

    async function confirmArchive() {
        if (!formElement) {
            return;
        }
        const data = new FormData(formElement);
        // An untouched photo input would add an empty file part to the request.
        stripEmptyFileParts(data);
        data.set("confirmArchive", "on");
        data.set("archivePluginsSubmitted", "1");
        data.delete("archivePlugin");
        data.delete("archiveDataset");
        for (const plugin of plugins) {
            const selected = plugin.datasets.filter(
                (dataset) => included[encodeArchiveDatasetKey(plugin.pluginId, dataset.id)] !== false,
            );
            if (selected.length === 0) {
                continue;
            }
            data.append("archivePlugin", plugin.pluginId);
            for (const dataset of selected) {
                data.append("archiveDataset", encodeArchiveDatasetKey(plugin.pluginId, dataset.id));
            }
        }
        setPending(true);
        setArchiveError(null);
        try {
            const result = await completeAction(data);
            publishAdminNotice(result.notice);
            setDialogOpen(false);
            if (adminNoticeRefreshes(result.notice)) {
                router.refresh();
            }
        } catch {
            // Keep the dialog open so the failure stays visible and the form can be retried.
            setArchiveError(ARCHIVE_REQUEST_FAILED);
            publishAdminNotice({title: "Archive failed", body: ARCHIVE_REQUEST_FAILED, tone: "danger"});
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <form onSubmit={openDialog}>
                <input type="hidden" name="growId" value={growId}/>
                <AdminBand id="complete" title="Archive grow">
                    <div className="space-y-4">
                        <div className="grid gap-4 md:grid-cols-2">
                            <AdminField label="Harvest date">
                                <AdminInput
                                    name="harvestedAt"
                                    type="date"
                                    defaultValue={todayDateOnly()}
                                    required
                                />
                            </AdminField>
                            <AdminField label="Rating">
                                <AdminSelect name="rating" defaultValue="">
                                    <option value="">Not rated</option>
                                    <option value="5">5 - excellent</option>
                                    <option value="4">4 - good</option>
                                    <option value="3">3 - average</option>
                                    <option value="2">2 - poor</option>
                                    <option value="1">1 - failed</option>
                                </AdminSelect>
                            </AdminField>
                            <AdminField label="Wet weight (grams)">
                                <AdminInput
                                    name="wetWeightGrams"
                                    type="number"
                                    min={0}
                                    step="0.1"
                                    placeholder="e.g. 420"
                                />
                            </AdminField>
                            <AdminField label="Dry weight (grams)">
                                <AdminInput
                                    name="dryWeightGrams"
                                    type="number"
                                    min={0}
                                    step="0.1"
                                    placeholder="e.g. 120"
                                />
                            </AdminField>
                            <AdminField label="Drying duration (days)">
                                <AdminInput
                                    name="dryingDays"
                                    type="number"
                                    min={0}
                                    step="1"
                                    placeholder="e.g. 10"
                                />
                            </AdminField>
                            <AdminField label="Harvest photos" hint="JPEG, PNG or WebP. Up to 16 files.">
                                <AdminInput
                                    name="harvestPhotos"
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    multiple
                                />
                            </AdminField>
                        </div>
                        <AdminField label="Notes">
                            <AdminTextarea
                                name="finalNotes"
                                rows={4}
                                placeholder="Harvest impressions, lessons learned..."
                            />
                        </AdminField>
                        <AdminButton type="submit" tone="danger" className="w-full sm:w-auto">
                            Archive grow
                        </AdminButton>
                    </div>
                </AdminBand>
            </form>
            {dialogOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
                    <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto border border-(--admin-border) bg-(--admin-surface) p-5">
                        <h3 className="text-base font-semibold text-(--admin-text)">Archive this grow?</h3>
                        <p className="mt-2 text-sm text-(--admin-muted)">
                            Each plugin decides which datasets to copy into this grow&apos;s archive.
                            Uncheck a dataset to leave that live data out. Grow details, harvest
                            fields, pictures and AI assessments are always archived.
                        </p>
                        <div className="mt-4 space-y-4">
                            {plugins.length === 0 ? (
                                <p className="text-sm text-(--admin-muted)">
                                    No installed plugins expose archive data.
                                </p>
                            ) : (
                                <>
                                    <AdminCheckboxRow
                                        checked={archiveEverything}
                                        onChange={(event) => setAll(event.currentTarget.checked)}
                                        label="Archive everything"
                                        description="Select every plugin dataset below."
                                    />
                                    {plugins.map((plugin) => (
                                        <div key={plugin.pluginId} className="space-y-2">
                                            <p className="text-xs font-semibold uppercase tracking-wide text-(--admin-muted)">
                                                {plugin.pluginName}
                                            </p>
                                            {plugin.datasets.map((dataset) => {
                                                const key = encodeArchiveDatasetKey(plugin.pluginId, dataset.id);
                                                return (
                                                    <AdminCheckboxRow
                                                        key={key}
                                                        checked={included[key] !== false}
                                                        onChange={(event) => {
                                                            const checked = event.currentTarget.checked;
                                                            setIncluded((current) => ({
                                                                ...current,
                                                                [key]: checked,
                                                            }));
                                                        }}
                                                        label={dataset.label}
                                                        description={dataset.description || undefined}
                                                    />
                                                );
                                            })}
                                        </div>
                                    ))}
                                </>
                            )}
                        </div>
                        {archiveError ? (
                            <div className="mt-4">
                                <AdminNotice tone="danger" title="Archive failed">
                                    {archiveError}
                                </AdminNotice>
                            </div>
                        ) : null}
                        <div className="mt-5 flex flex-wrap justify-end gap-2">
                            <AdminButton type="button" onClick={() => setDialogOpen(false)} disabled={pending}>
                                Cancel
                            </AdminButton>
                            <AdminButton
                                type="button"
                                tone="danger"
                                onClick={confirmArchive}
                                disabled={pending}
                            >
                                {pending ? "Archiving..." : "Archive grow"}
                            </AdminButton>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
