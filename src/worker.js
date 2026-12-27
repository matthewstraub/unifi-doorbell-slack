// UniFi doorbell to Slack
//
// A Cloudflare Worker that takes the webhook UniFi Protect sends when someone
// rings the doorbell, and posts the snapshot to a Slack channel. If the photo
// can't be posted, a text message goes out instead, so a ring is never missed.
//
// Settings (the README walks through each one)
//   SLACK_BOT_TOKEN   secret  Bot token from your Slack app, starts with xoxb-
//   WEBHOOK_SECRET    secret  Long random string. Protect posts to
//                             https://<your worker>/<WEBHOOK_SECRET>
//   SLACK_CHANNEL_ID  text    The channel to post in, like C0123456789
//   MESSAGE           text    Optional. What the post says.

const DEFAULT_MESSAGE = ":bell: Someone's at the door";

export default {
  async fetch(request, env, ctx) {
    if (!env.WEBHOOK_SECRET || !env.SLACK_BOT_TOKEN || !env.SLACK_CHANNEL_ID) {
      return new Response("Worker is missing configuration", { status: 500 });
    }

    const { pathname } = new URL(request.url);
    if (request.method !== "POST" || pathname !== `/${env.WEBHOOK_SECRET}`) {
      return new Response("Not found", { status: 404 });
    }

    let payload = {};
    try {
      payload = await request.json();
    } catch {
      // No usable body. A text post still goes out below.
    }

    // Answer Protect right away and finish the Slack work in the background.
    ctx.waitUntil(notify(env, payload));
    return new Response("ok");
  },
};

async function notify(env, payload) {
  const message = env.MESSAGE || DEFAULT_MESSAGE;
  const thumbnail = payload?.alarm?.thumbnail;
  const hasThumbnail = typeof thumbnail === "string" && thumbnail.includes("base64,");

  // One line per ring in the Worker's logs. The photo itself is never logged.
  console.log(JSON.stringify({
    alarm: payload?.alarm?.name ?? null,
    alarmFields: Object.keys(payload?.alarm ?? {}),
    hasThumbnail,
  }));

  if (hasThumbnail) {
    try {
      const bytes = base64ToBytes(thumbnail.split("base64,")[1]);
      await postPhoto(env, bytes, message);
      return;
    } catch (err) {
      console.error("Photo upload failed, falling back to text:", err);
    }
  }

  try {
    await slack(env, "chat.postMessage", { channel: env.SLACK_CHANNEL_ID, text: message });
  } catch (err) {
    console.error("Text post failed:", err);
  }
}

// Slack takes files in three steps: ask for an upload URL, send the bytes to
// it, then finish the upload with the channel and the message.
async function postPhoto(env, bytes, message) {
  const { upload_url, file_id } = await slack(env, "files.getUploadURLExternal", {
    filename: `doorbell-${Date.now()}.jpg`,
    length: String(bytes.length),
  });

  // The upload URL is presigned: it takes the raw bytes and no token.
  const upload = await fetch(upload_url, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });
  if (!upload.ok) throw new Error(`Upload failed with status ${upload.status}`);

  await slack(env, "files.completeUploadExternal", {
    files: JSON.stringify([{ id: file_id, title: "Doorbell" }]),
    channel_id: env.SLACK_CHANNEL_ID,
    initial_comment: message,
  });
}

async function slack(env, method, params) {
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) form.append(key, value);

  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}` },
    body: form,
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method} failed: ${data.error}`);
  return data;
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
