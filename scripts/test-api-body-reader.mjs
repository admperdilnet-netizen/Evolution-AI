import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import ts from "typescript";

const source = await readFile(resolve(process.cwd(), "app/api/_utils.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext
  }
}).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
const { readJsonBody } = await import(moduleUrl);

function request(body, headers = {}) {
  return new Request("https://example.test/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body
  });
}

const valid = await readJsonBody(request('{"ok":true}'), 100);
assert.deepEqual(valid, { ok: true, value: { ok: true } });

const exactLimit = await readJsonBody(request('{"a":1}'), 7);
assert.deepEqual(exactLimit, { ok: true, value: { a: 1 } });

const invalidJson = await readJsonBody(request('{"broken":'), 100);
assert.equal(invalidJson.ok, false);
assert.equal(invalidJson.status, 400);

const multibyteBody = '{"q":"💖"}';
const multibyteTooLarge = await readJsonBody(request(multibyteBody), multibyteBody.length);
assert.equal(multibyteTooLarge.ok, false);
assert.equal(multibyteTooLarge.status, 413);

const missingBody = await readJsonBody(new Request("https://example.test/api", { method: "POST" }), 100);
assert.equal(missingBody.ok, false);
assert.equal(missingBody.status, 400);

let canceled = false;
const stream = new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('{"payload":'));
    controller.enqueue(new TextEncoder().encode('"too large"}'));
  },
  cancel() {
    canceled = true;
  }
});
const streamingRequest = new Request("https://example.test/api", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: stream,
  duplex: "half"
});
const streamedTooLarge = await readJsonBody(streamingRequest, 8);
assert.equal(streamedTooLarge.ok, false);
assert.equal(streamedTooLarge.status, 413);
assert.equal(canceled, true, "oversized streams should be canceled as soon as the byte limit is exceeded");

console.log("OK: JSON body reader handles valid, malformed, exact-limit, multibyte and oversized streaming bodies.");
