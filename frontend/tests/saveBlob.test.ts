import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { mimeTypeForFilename, saveBlob } from "../lib/saveBlob.ts";

type Bridge = Record<string, unknown>;

function setBridge(bridge: Bridge | undefined) {
  (globalThis as Record<string, unknown>).window =
    bridge === undefined ? {} : { AndroidBridge: bridge };
}

test("mimeTypeForFilename infers known types", () => {
  assert.equal(mimeTypeForFilename("paper.PDF"), "application/pdf");
  assert.equal(
    mimeTypeForFilename("paper.docx"),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
  assert.equal(mimeTypeForFilename("submissions.zip"), "application/zip");
  assert.equal(mimeTypeForFilename("noext"), "application/octet-stream");
});

test("saveBlob streams >256KB blobs to the chunked Android bridge", async () => {
  const chunks: string[] = [];
  let begun: [string, string] | null = null;
  let finished = false;
  setBridge({
    beginDownload: (name: string, mime: string) => {
      begun = [name, mime];
      return "id-1";
    },
    appendChunk: (id: string, chunk: string) => {
      assert.equal(id, "id-1");
      chunks.push(chunk);
      return true;
    },
    finishDownload: () => {
      finished = true;
      return true;
    },
    abortDownload: () => assert.fail("should not abort"),
  });
  const data = new Uint8Array(600 * 1024).map((_, i) => i % 251);
  // Generic blob type -> mime must be inferred from the filename.
  await saveBlob(new Blob([data]), "submissions.zip");
  assert.deepEqual(begun, ["submissions.zip", "application/zip"]);
  assert.equal(chunks.length, 3); // 256K + 256K + remainder
  assert.ok(finished);
  const decoded = Buffer.concat(chunks.map((c) => Buffer.from(c, "base64")));
  assert.deepEqual(new Uint8Array(decoded), data);
});

test("saveBlob aborts the bridge download when a chunk fails", async () => {
  let aborted = "";
  setBridge({
    beginDownload: () => "id-2",
    appendChunk: () => false,
    finishDownload: () => true,
    abortDownload: (id: string) => {
      aborted = id;
    },
  });
  await assert.rejects(
    () => saveBlob(new Blob(["hello"], { type: "text/plain" }), "a.txt"),
    /Download failed/
  );
  assert.equal(aborted, "id-2");
});

test("saveBlob falls back to the legacy saveBase64File bridge", async () => {
  let saved: [string, string, string] | null = null;
  // Node has no FileReader; provide a minimal stand-in.
  (globalThis as Record<string, unknown>).FileReader = class {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(blob: Blob) {
      blob.arrayBuffer().then((buf) => {
        this.result =
          "data:application/pdf;base64," +
          Buffer.from(buf).toString("base64");
        this.onload?.();
      });
    }
  };
  setBridge({
    saveBase64File: (dataUrl: string, name: string, mime: string) => {
      saved = [dataUrl, name, mime];
    },
  });
  await saveBlob(new Blob(["%PDF"], { type: "application/pdf" }), "qp.pdf");
  assert.equal(saved?.[1], "qp.pdf");
  assert.equal(saved?.[2], "application/pdf");
  assert.match(saved?.[0] ?? "", /^data:application\/pdf;base64,/);
});

test("saveBlob anchor fallback does not revoke the object URL immediately", async () => {
  setBridge(undefined);
  let revoked = false;
  let clicked = false;
  const link: Record<string, unknown> = {
    click: () => {
      clicked = true;
    },
    remove: () => {},
  };
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:fake";
  URL.revokeObjectURL = () => {
    revoked = true;
  };
  (globalThis as Record<string, unknown>).document = {
    createElement: () => link,
    body: { appendChild: () => {} },
  };
  try {
    await saveBlob(new Blob(["x"], { type: "text/csv" }), "roster.csv");
    assert.ok(clicked);
    assert.equal(link.download, "roster.csv");
    assert.equal(revoked, false); // delayed 60s, not immediate
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    delete (globalThis as Record<string, unknown>).document;
  }
});
