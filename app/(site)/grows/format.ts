import {isDateOnly} from "@/lib/date-only";

export function formatDateDisplay(value: string): string {
    if (isDateOnly(value)) {
        const [year, month, day] = value.split("-");
        return `${day}.${month}.${year}`;
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
        return value;
    }

    return new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "UTC",
    }).format(parsed);
}

/** Whole days between seeding and harvest; null when either date is unparseable. */
export function growDurationDays(seededAt: string, harvestedAt: string): number | null {
    const start = new Date(`${seededAt}T00:00:00Z`);
    const end = new Date(`${harvestedAt}T00:00:00Z`);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return null;
    }

    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    return days >= 0 ? days : null;
}

export function formatGrams(value: number | null | undefined): string | null {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
    }
    return `${value} g`;
}

export function formatRating(value: number | null | undefined): string | null {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
        return null;
    }
    return `${value} / 5`;
}

export function formatDryingDays(value: number | null | undefined): string | null {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        return null;
    }
    return value === 1 ? "1 day" : `${value} days`;
}
