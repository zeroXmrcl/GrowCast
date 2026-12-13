import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {stripEmptyFileParts} from "../lib/admin/archive-form-data.ts";

describe("stripEmptyFileParts", () => {
    it("drops empty file parts and keeps text fields", () => {
        const data = new FormData();
        data.append("harvestedAt", "2026-12-05");
        data.append("harvestPhotos", new File([], ""));
        stripEmptyFileParts(data);
        assert.equal(data.get("harvestedAt"), "2026-12-05");
        assert.equal(data.getAll("harvestPhotos").length, 0);
    });

    it("drops zero-byte and unnamed files but keeps real photos", () => {
        const data = new FormData();
        data.append("harvestPhotos", new File([], "empty.jpg"));
        data.append("harvestPhotos", new File([new Uint8Array([1, 2, 3])], ""));
        data.append("harvestPhotos", new File([new Uint8Array([1, 2, 3])], "a.jpg", {type: "image/jpeg"}));
        data.append("harvestPhotos", new File([new Uint8Array([4])], "b.png", {type: "image/png"}));
        stripEmptyFileParts(data);
        const kept = data.getAll("harvestPhotos") as File[];
        assert.deepEqual(kept.map((file) => file.name), ["a.jpg", "b.png"]);
    });

    it("leaves a form without file parts untouched", () => {
        const data = new FormData();
        data.append("archiveDataset", "growcast.ggs::climate");
        data.append("archiveDataset", "growcast.ggs::water");
        stripEmptyFileParts(data);
        assert.deepEqual(data.getAll("archiveDataset"), ["growcast.ggs::climate", "growcast.ggs::water"]);
    });
});
