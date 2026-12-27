// Runs the Worker against a stand in for Slack, so nothing real gets posted.
//   npm test
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";

const env = { WEBHOOK_SECRET: "s3cret", SLACK_BOT_TOKEN: "xoxb-test", SLACK_CHANNEL_ID: "C0TEST" };
const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const ringWithPhoto = {
  alarm: { name: "Doorbell ring", thumbnail: `data:image/jpeg;base64,${photo.toString("base64")}` },
};

const realFetch = globalThis.fetch;
const { log, error } = console;
let calls, uploadStatus, slackError;

beforeEach(() => {
  calls = [];
  uploadStatus = 200;
  slackError = null;
  console.log = console.error = () => {};
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), headers: init.headers ?? {} };
    if (init.body instanceof FormData) call.form = Object.fromEntries(init.body.entries());
    if (init.body instanceof Uint8Array) call.bytes = init.body.length;
    calls.push(call);
    if (call.url.startsWith("https://files.slack.com/")) return new Response("OK", { status: uploadStatus });
    if (slackError && call.url.endsWith(slackError)) return Response.json({ ok: false, error: "nope" });
    if (call.url.endsWith("files.getUploadURLExternal")) {
      return Response.json({ ok: true, upload_url: "https://files.slack.com/upload/v1/abc", file_id: "F123" });
    }
    return Response.json({ ok: true });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, { log, error });
});

async function send({ path = "/s3cret", method = "POST", body = "{}", vars = env } = {}) {
  const pending = [];
  const request = new Request(`https://doorbell.example.workers.dev${path}`, {
    method,
    body: method === "GET" ? undefined : body,
  });
  const response = await worker.fetch(request, vars, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  return response;
}

const methods = () => calls.map((c) => c.url.split("/").pop());

test("a ring with a snapshot posts the photo and the message", async () => {
  const res = await send({ body: JSON.stringify(ringWithPhoto) });
  assert.equal(res.status, 200);
  assert.deepEqual(methods(), ["files.getUploadURLExternal", "abc", "files.completeUploadExternal"]);
  assert.equal(calls[0].form.length, String(photo.length));
  assert.equal(calls[1].bytes, photo.length);
  assert.equal(calls[1].headers.Authorization, undefined, "the upload URL must not get the bot token");
  assert.equal(calls[2].form.channel_id, "C0TEST");
  assert.equal(calls[2].form.initial_comment, ":bell: Someone's at the door");
});

test("a ring without a snapshot posts text", async () => {
  await send({ body: JSON.stringify({ alarm: { name: "Doorbell ring" } }) });
  assert.deepEqual(methods(), ["chat.postMessage"]);
  assert.equal(calls[0].form.text, ":bell: Someone's at the door");
});

test("a failed photo upload falls back to text", async () => {
  uploadStatus = 500;
  await send({ body: JSON.stringify(ringWithPhoto) });
  assert.equal(methods().at(-1), "chat.postMessage");
});

test("a Slack error on the photo falls back to text", async () => {
  slackError = "files.completeUploadExternal";
  await send({ body: JSON.stringify(ringWithPhoto) });
  assert.equal(methods().at(-1), "chat.postMessage");
});

test("a body that isn't JSON still posts text", async () => {
  const res = await send({ body: "not json" });
  assert.equal(res.status, 200);
  assert.deepEqual(methods(), ["chat.postMessage"]);
});

test("MESSAGE replaces the default text", async () => {
  await send({ vars: { ...env, MESSAGE: "Ding dong" } });
  assert.equal(calls[0].form.text, "Ding dong");
});

test("the wrong path or method never reaches Slack", async () => {
  for (const attempt of [{ path: "/" }, { path: "/wrong" }, { path: "/s3cret/" }, { method: "GET" }]) {
    const res = await send(attempt);
    assert.equal(res.status, 404);
  }
  assert.equal(calls.length, 0);
});

test("missing settings are reported instead of failing quietly", async () => {
  for (const name of Object.keys(env)) {
    const res = await send({ vars: { ...env, [name]: "" } });
    assert.equal(res.status, 500);
  }
  assert.equal(calls.length, 0);
});
