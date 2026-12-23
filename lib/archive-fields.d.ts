export function isSerialFieldName(name: string): boolean;
export function normalizeSerial(value: string | number): string;
export function stripSerialFields<T>(value: T): T;
export function stripPublicPluginLive<T>(live: T): T;
export function cleanArchiveDirectory(
    archiveDir: string,
    options?: {
        write?: boolean;
        preserveMetadata?: boolean;
        pluginsDir?: string;
        metrics?: Record<string, string[]>;
        allowMissingPluginsDir?: boolean;
        strictPluginManifests?: boolean;
    },
): Promise<{
    notices: string[];
    changes: Array<{
        file: string;
        serials: number;
        metrics: number;
        lines: number;
        repaired: number;
        invalid: number;
    }>;
}>;
