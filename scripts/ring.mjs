// Sends your Worker the same kind of payload a real ring does, so you can test
// the photo post without anyone at the door. (Protect's own Test Alarm button
// never includes a photo.)
//
//   npm run ring -- https://doorbell-slack.<you>.workers.dev/<WEBHOOK_SECRET> samples/visitor.jpg
//
// Leave the photo off to test the text post.
import { readFile } from "node:fs/promises";

const [url, photo] = process.argv.slice(2);
if (!url) {
  console.error("Usage: npm run ring -- <worker URL with the secret path> [photo.jpg]");
  process.exit(1);
}

const alarm = { name: "Test ring" };
if (photo) alarm.thumbnail = `data:image/jpeg;base64,${(await readFile(photo)).toString("base64")}`;

const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ alarm }),
});
console.log(`${res.status} ${await res.text()}`);
if (!res.ok) process.exit(1);
