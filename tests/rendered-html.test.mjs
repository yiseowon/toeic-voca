import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("contains every numbered source word", async () => {
  const data = JSON.parse(await readFile(new URL("../app/vocab.json", import.meta.url), "utf8"));
  assert.equal(data.length, 2109);
  assert.deepEqual(data.map((item) => item.id), Array.from({ length: 2109 }, (_, i) => i + 1));
  assert.ok(data.every((item) => /^[a-z][a-z .'-]*$/.test(item.word)));
  assert.ok(data.every((item) => item.meanings.length > 0));
});

test("server renders the finished study app", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>토익 2,109 단어 암기<\/title>/);
  assert.match(html, /학습 기록 불러오는 중/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});
