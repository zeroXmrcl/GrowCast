import Link from "next/link";
import {AdminNotice, type Tone} from "@/components/admin/ui";
import {isAdminNoticeId, type AdminNoticeId} from "@/lib/admin/notice";
import type {ReactNode} from "react";

type NoticeContent = {tone: Tone; title: string; body: ReactNode};

const NOTICES: Record<AdminNoticeId, NoticeContent> = {
    saved: {tone: "success", title: "Configuration saved", body: "Done."},
    archived: {
        tone: "success",
        title: "Grow archived",
        body: (
            <>
                The grow was moved to the archive and the current grow was reset.{" "}
                <Link href="/grows" className="underline" target="_blank">
                    View past grows
                </Link>
            </>
        ),
    },
    archived_reset_warning: {
        tone: "warning",
        title: "Grow archived — reload Settings",
        body: "The archive was published, but the live grow could not be reset. Reload Settings before editing the current grow.",
    },
    archived_cleanup_warning: {
        tone: "warning",
        title: "Grow archived — leftover live media",
        body: "The archive was published and the current grow was reset, but some live snapshots or pictures could not be deleted.",
    },
    save_failed: {
        tone: "danger",
        title: "Save failed",
        body: "Could not save all settings. Review logs and try again.",
    },
    stale_grow: {
        tone: "warning",
        title: "Grow already changed",
        body: "This grow was archived or replaced. Reload Settings and try again.",
    },
    archive_failed: {
        tone: "danger",
        title: "Archive failed",
        body: "Could not archive the grow. Review logs and try again — the current grow was left untouched.",
    },
    archive_not_confirmed: {
        tone: "warning",
        title: "Archive not confirmed",
        body: "Confirm in the archive dialog to complete and archive the grow.",
    },
    uploaded: {tone: "success", title: "Pictures uploaded", body: "Done."},
    uploaded_partial: {
        tone: "warning",
        title: "Some pictures were skipped",
        body: "Files that are not valid JPEG/PNG/WebP images or exceed 15 MB were skipped. The rest were uploaded.",
    },
    deleted: {tone: "success", title: "Picture deleted", body: "Done."},
    rotated: {
        tone: "success",
        title: "Picture rotated",
        body: "Turned 90° clockwise. Click again if you need another quarter turn.",
    },
    media_no_files: {
        tone: "warning",
        title: "No files selected",
        body: "Choose at least one image to upload.",
    },
    media_too_many_files: {
        tone: "warning",
        title: "Too many files",
        body: "Upload at most 2 files at a time.",
    },
    media_invalid_file: {
        tone: "danger",
        title: "Could not decode the image",
        body: "The file could not be decoded as JPEG, PNG, or WebP (max 15 MB each). Camera photos from iPhone are supported. If this keeps failing, export a smaller JPEG and try again.",
    },
    media_encoder_unavailable: {
        tone: "danger",
        title: "Image encoder unavailable",
        body: "The server could not encode this picture. Check that Sharp is installed in the image, then retry.",
    },
    media_upload_failed: {
        tone: "danger",
        title: "Upload failed",
        body: "Could not save the pictures. Review logs and try again.",
    },
    media_payload_too_large: {
        tone: "warning",
        title: "Upload too large",
        body: "The request exceeded the 40 MB upload limit. Choose fewer or smaller pictures and try again.",
    },
    media_delete_failed: {
        tone: "danger",
        title: "Delete failed",
        body: "Could not delete the picture. Review logs and try again.",
    },
    media_rotate_failed: {
        tone: "danger",
        title: "Rotate failed",
        body: "Could not rotate the picture. Review logs and try again.",
    },
    archive_updated: {tone: "success", title: "Archive updated", body: "Done."},
    archive_deleted: {
        tone: "success",
        title: "Archive deleted",
        body: "The archive and all of its media were removed.",
    },
    archive_not_found: {
        tone: "danger",
        title: "Archive not found",
        body: "The requested archive does not exist.",
    },
    archive_update_failed: {
        tone: "danger",
        title: "Update failed",
        body: "Could not save the archive details. Review logs and try again.",
    },
    archive_media_deleted: {tone: "success", title: "Files deleted", body: "Done."},
    archive_media_delete_failed: {
        tone: "danger",
        title: "Delete failed",
        body: "Could not delete the selected files. Review logs and try again.",
    },
    archive_none_selected: {
        tone: "warning",
        title: "Nothing selected",
        body: "Tick at least one file to delete.",
    },
    archive_delete_not_confirmed: {
        tone: "warning",
        title: "Deletion not confirmed",
        body: "Tick the confirmation checkbox to delete the archive.",
    },
    archive_delete_failed: {
        tone: "danger",
        title: "Delete failed",
        body: "Could not delete the archive. Review logs and try again.",
    },
    archive_reopened: {
        tone: "success",
        title: "Grow reopened",
        body: "This archive was copied back to the current grow. The archive itself was kept.",
    },
    archive_reopen_failed: {
        tone: "danger",
        title: "Reopen failed",
        body: "Could not restore this archive as the current grow. Review logs and try again.",
    },
    archive_reopen_not_confirmed: {
        tone: "warning",
        title: "Reopen not confirmed",
        body: "Tick the confirmation checkbox to replace the current grow with this archive.",
    },
    ai_summary_ready: {
        tone: "success",
        title: "AI Assessment updated",
        body: "The public card now shows the new score. The plant photo is not published.",
    },
    ai_summary_failed: {
        tone: "danger",
        title: "AI Assessment failed",
        body: "xAI did not answer or the JSON was invalid. Check the logs and try again later.",
    },
    ai_summary_rate_limited: {
        tone: "warning",
        title: "Please wait",
        body: "Regenerate is limited to once every 10 minutes so unused API spend stays low.",
    },
    ai_summary_no_key: {
        tone: "warning",
        title: "XAI_API_KEY is missing",
        body: "Set XAI_API_KEY in .env.local (server only) and restart GrowCast.",
    },
    ai_summary_daily_cap: {
        tone: "warning",
        title: "Daily cap reached",
        body: "At most 5 xAI calls per Berlin day (scheduler and regenerate combined). Try again tomorrow or check the logs.",
    },
};

export function adminNoticeContent(notice: string): NoticeContent | null {
    if (!isAdminNoticeId(notice)) {
        return null;
    }
    return NOTICES[notice];
}

export function AdminFlashNotice({notice}: {notice?: string}) {
    const content = notice ? adminNoticeContent(notice) : null;
    if (!content) {
        return null;
    }

    return (
        <AdminNotice tone={content.tone} title={content.title}>
            {content.body}
        </AdminNotice>
    );
}
