import {existsSync} from "node:fs";
import {chmod} from "node:fs/promises";
import path from "node:path";
import {atomicWriteFile} from "@/lib/atomic-file";
import {growcastDataDir} from "@/lib/data-paths";
import {pluginDataDir} from "@/lib/plugins/paths";

const RESTREAM_PLUGIN_ID = "growcast.restream";

/**
 * Where the camera look lived before the core owned it, newest first.
 * The core adopts the first one it finds when it has no look of its own.
 */
export function legacyCameraLookFiles(): string[] {
    return [
        path.join(pluginDataDir(RESTREAM_PLUGIN_ID), "camera-look.json"),
        path.join(growcastDataDir(), "restream", "camera-look.json"),
    ];
}

/**
 * Copies the core look to the Restream plugin data directory so its program
 * scene keeps following the core. Skipped when that directory does not exist.
 */
export async function mirrorCameraLookToRestream(contents: string): Promise<void> {
    const dir = pluginDataDir(RESTREAM_PLUGIN_ID);
    if (!existsSync(dir)) {
        return;
    }
    const file = path.join(dir, "camera-look.json");
    try {
        await atomicWriteFile(file, contents, 0o600);
        await chmod(file, 0o600).catch(() => undefined);
    } catch {
        // The core look is saved; a failed mirror must not fail the save.
    }
}
