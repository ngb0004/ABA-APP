import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { zipFiles } from "@/lib/zip";
import { readZip } from "../helpers/zip";

describe("zip writer", () => {
  const files = [
    { name: "record.pdf", data: Buffer.from("%PDF-1.7 not really compressible \x00\x01\x02") },
    { name: "csv/sessions.csv", data: Buffer.from("date,cpt\n".repeat(200)) },
    { name: "notes/é.txt", data: Buffer.from("accented name, UTF-8 flag") },
    { name: "empty.txt", data: Buffer.alloc(0) },
  ];

  it("round-trips every file with its CRC", () => {
    const zip = zipFiles(files);
    const back = readZip(zip);
    expect([...back.keys()]).toEqual(files.map((f) => f.name));
    for (const f of files) expect(back.get(f.name)!.equals(f.data)).toBe(true);
  });

  it("is deterministic: the same files make the same bytes", () => {
    expect(zipFiles(files).equals(zipFiles(files))).toBe(true);
  });

  it("is readable by a standard unzip tool", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zip-test-"));
    const file = path.join(dir, "t.zip");
    writeFileSync(file, zipFiles(files));
    let out = "";
    try {
      out = execFileSync("unzip", ["-t", file], { encoding: "utf8" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // no unzip on this machine
      throw e;
    }
    expect(out).toMatch(/No errors detected/);
  });

  it("refuses unsafe or duplicate names", () => {
    expect(() => zipFiles([{ name: "../x", data: Buffer.alloc(1) }])).toThrow(/Unsafe/);
    expect(() => zipFiles([{ name: "/x", data: Buffer.alloc(1) }])).toThrow(/Unsafe/);
    expect(() =>
      zipFiles([
        { name: "a", data: Buffer.alloc(1) },
        { name: "a", data: Buffer.alloc(1) },
      ]),
    ).toThrow(/Duplicate/);
  });
});
