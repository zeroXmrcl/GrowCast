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
    },
): Promise<{
    changes: Array<{
        file: string;
        serials: number;
        metrics: number;
        lines: number;
    }>;
}>;
