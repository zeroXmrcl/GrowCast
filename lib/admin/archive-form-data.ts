/**
 * Remove file parts that carry no file. An untouched `<input type="file">`
 * still serialises as a part with an empty filename and zero bytes. That part
 * adds nothing for the server action and makes the request a file upload,
 * which proxies and WAFs may treat differently from a plain form post.
 */
export function stripEmptyFileParts(data: FormData): void {
    for (const key of new Set(data.keys())) {
        const values = data.getAll(key);
        const kept = values.filter((value) => typeof value === "string" || (value.size > 0 && value.name !== ""));
        if (kept.length === values.length) {
            continue;
        }
        data.delete(key);
        for (const value of kept) {
            data.append(key, value);
        }
    }
}
