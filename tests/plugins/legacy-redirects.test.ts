import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {LEGACY_PERMANENT_REDIRECTS} from "../../lib/plugins/legacy-redirects.ts";

describe("legacy permanent redirects", () => {
    it("sends the old first-grow slug to the archived watermelon candy grow", () => {
        const redirect = LEGACY_PERMANENT_REDIRECTS.find(
            (entry) => entry.source === "/grows/2026-08-21-grow-starting-today",
        );
        assert.deepEqual(redirect, {
            source: "/grows/2026-08-21-grow-starting-today",
            destination: "/grows/2026-04-23-cbd-fix-watermelon-candy",
            permanent: true,
        });
    });
});
