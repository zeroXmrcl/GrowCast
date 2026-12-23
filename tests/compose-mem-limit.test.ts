import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";
import {describe, it} from "node:test";

describe("compose app memory limit", () => {
    it("sets a configurable memory limit on the growcast service", () => {
        const compose = readFileSync(path.join(process.cwd(), "docker-compose.yml"), "utf8");
        const growcast = compose.split(/^  growcast:\s*$/m)[1] ?? "";
        assert.match(growcast, /mem_limit:\s*\$\{GROWCAST_MEM_LIMIT:-1g\}/);
    });
});
