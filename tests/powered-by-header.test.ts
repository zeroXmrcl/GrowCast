import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";
import {describe, it} from "node:test";

describe("response header config", () => {
    it("turns off the framework powered-by header", () => {
        const config = readFileSync(path.join(process.cwd(), "next.config.ts"), "utf8");
        assert.match(config, /poweredByHeader:\s*false/);
    });
});
