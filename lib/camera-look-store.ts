import {readFile} from "node:fs/promises";
import path from "node:path";
import {atomicWriteFile} from "@/lib/atomic-file";
import {
    EMPTY_CAMERA_LOOK,
    parseCameraLook,
    type CameraLook,
} from "@/lib/camera-look";
import {growcastDataDir} from "@/lib/data-paths";
import {legacyCameraLookFiles, mirrorCameraLookToRestream} from "@/lib/plugins/legacy-camera-look";

/** The core owns the look. This file is the source of truth. */
export function cameraLookFile(): string {
    return path.join(growcastDataDir(), "camera-look.json");
}

async function readLookFile(file: string): Promise<CameraLook | null> {
    try {
        return parseCameraLook(JSON.parse(await readFile(file, "utf8")));
    } catch {
        return null;
    }
}

function serializeLook(look: CameraLook): string {
    return `${JSON.stringify(look, null, 2)}\n`;
}

async function persistLook(file: string, look: CameraLook): Promise<void> {
    await atomicWriteFile(file, serializeLook(look), 0o600);
}

/**
 * Reads the look the core serves to the site and the overlay.
 * On first read it adopts the look the Restream plugin used to keep, so the
 * saved grade survives without the plugin being enabled.
 */
export async function readCameraLook(): Promise<CameraLook> {
    const own = await readLookFile(cameraLookFile());
    if (own) {
        return own;
    }
    for (const legacy of legacyCameraLookFiles()) {
        const adopted = await readLookFile(legacy);
        if (adopted) {
            await persistLook(cameraLookFile(), adopted).catch(() => undefined);
            return adopted;
        }
    }
    return EMPTY_CAMERA_LOOK;
}

/**
 * Saves the look. It is also mirrored for the Restream program scene,
 * which keeps its own copy (see lib/plugins/legacy-camera-look.ts).
 */
export async function writeCameraLook(look: CameraLook): Promise<void> {
    const parsed = parseCameraLook(look);
    await persistLook(cameraLookFile(), parsed);
    await mirrorCameraLookToRestream(serializeLook(parsed));
}
