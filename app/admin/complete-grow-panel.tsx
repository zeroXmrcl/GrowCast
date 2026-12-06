"use client";

import {useState, type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {AdminBand} from "@/app/admin/admin-band";
import {
    AdminButton,
    AdminCheckboxRow,
    AdminField,
    AdminInput,
    AdminSelect,
    AdminTextarea,
} from "@/components/admin/ui";
import type {AdminActionResult} from "@/lib/admin/action-result";
import {adminNoticeRefreshes} from "@/lib/admin/action-result";
import {publishAdminNotice} from "@/lib/admin/publish-notice";
import {todayDateOnly} from "@/lib/date-only";
import type {ArchiveCandidatePlugin} from "@/lib/plugins/hooks";

type CompleteGrowPanelProps = {
    growId: string;
    plugins: ArchiveCandidatePlugin[];
    completeAction: (formData: FormData) => Promise<AdminActionResult>;
};

export function CompleteGrowPanel({growId, plugins, completeAction}: CompleteGrowPanelProps) {
    const router = useRouter();
    const [dialogOpen, setDialogOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [formElement, setFormElement] = useState<HTMLFormElement | null>(null);
    const [included, setIncluded] = useState<Record<string, boolean>>(() =>
        Object.fromEntries(plugins.map((plugin) => [plugin.pluginId, true])),
    );

    function openDialog(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setFormElement(event.currentTarget);
        setDialogOpen(true);
    }

    async function confirmArchive() {
        if (!formElement) {
            return;
        }
        const data = new FormData(formElement);
        data.set("confirmArchive", "on");
        data.set("archivePluginsSubmitted", "1");
        data.delete("archivePlugin");
        for (const plugin of plugins) {
            if (included[plugin.pluginId] !== false) {
                data.append("archivePlugin", plugin.pluginId);
            }
        }
        setPending(true);
        try {
            const result = await completeAction(data);
            publishAdminNotice(result.notice);
            setDialogOpen(false);
            if (adminNoticeRefreshes(result.notice)) {
                router.refresh();
            }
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
                            Plugin data is copied into this grow&apos;s archive now. Uncheck a plugin
                            to leave its live data out of this archive.
                        </p>
                        <div className="mt-4 space-y-2">
                            {plugins.length === 0 ? (
                                <p className="text-sm text-(--admin-muted)">
                                    No installed plugins expose archive data. Grow details, harvest
                                    fields, pictures and AI assessments are still archived.
                                </p>
                            ) : (
                                plugins.map((plugin) => (
                                    <AdminCheckboxRow
                                        key={plugin.pluginId}
                                        checked={included[plugin.pluginId] !== false}
                                        onChange={(event) => {
                                            const checked = event.currentTarget.checked;
                                            setIncluded((current) => ({
                                                ...current,
                                                [plugin.pluginId]: checked,
                                            }));
                                        }}
                                        label={plugin.pluginName}
                                        description={plugin.description || undefined}
                                    />
                                ))
                            )}
                        </div>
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
