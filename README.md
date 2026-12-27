# UniFi Doorbell to Slack

When someone rings a UniFi doorbell, their photo shows up in a Slack channel.

![An illustration of a chat channel called front-door. The Front Door app has posted "Someone's at the door" with a doorbell photo of a delivery person holding a lunch bag, and a coworker named Dana has replied "That's my lunch, on my way."](assets/channel.png)

It's one small Cloudflare Worker with no dependencies and no server to look after. UniFi Protect calls it when the doorbell rings, and it posts the snapshot to the channel you pick.

## Why it needs a Worker

UniFi Protect can already post to Slack, but only as text. The snapshot is only available through a custom webhook, where it arrives as base64 inside the JSON, and Slack's own webhooks can't turn that into a photo. Something has to sit in the middle and do the upload:

```
Doorbell  →  UniFi Protect  →  Worker  →  Slack
```

If the photo ever fails to upload, the Worker posts the text by itself, so a ring is never missed.

## What you need

- A UniFi doorbell with a camera, set up in UniFi Protect
- A [Cloudflare account](https://dash.cloudflare.com/sign-up). The free plan is plenty.
- Permission to add an app to your Slack workspace
- [Node.js](https://nodejs.org) 22.19 or later on the computer you deploy from

## Set it up

### 1. Create the Slack app

1. Go to [api.slack.com/apps](https://api.slack.com/apps) and choose **Create New App**, then **From a manifest**.
2. Pick your workspace and paste in [`slack-app-manifest.json`](slack-app-manifest.json). It asks for two permissions: post messages and upload files.
3. Install the app to your workspace, then copy the **Bot User OAuth Token** from **OAuth & Permissions**. It starts with `xoxb-`.
4. In the channel you want the photos in, type `/invite @Front Door`.
5. Click the channel's name and copy the **Channel ID** from the bottom of the About tab.

### 2. Deploy the Worker

```bash
git clone https://github.com/matthewstraub/unifi-doorbell-slack.git
cd unifi-doorbell-slack
npm install
```

Open `wrangler.jsonc` and set `SLACK_CHANNEL_ID` to your channel. Change `MESSAGE` too if you like. Then:

```bash
npx wrangler login
npx wrangler deploy

openssl rand -hex 32                      # makes your webhook secret, so copy it
npx wrangler secret put WEBHOOK_SECRET    # paste it here
npx wrangler secret put SLACK_BOT_TOKEN   # paste the xoxb- token here
```

Open the Worker's address in a browser to check it. **Not found** means it's ready, since it only answers on the secret path. **Worker is missing configuration** means one of the three required settings isn't there yet.

Prefer to skip the command line? Create a Worker in the Cloudflare dashboard, paste in [`src/worker.js`](src/worker.js), and add the settings under **Settings > Variables and Secrets**.

### 3. Point UniFi Protect at it

In UniFi Protect, open **Alarm Manager** and create an alarm:

| Setting | Value |
|---|---|
| Trigger | Activity, doorbell ring, scoped to your doorbell |
| Action | Webhook, then Custom Webhook |
| Delivery URL | `https://doorbell-slack.<your-subdomain>.workers.dev/<WEBHOOK_SECRET>` |
| Advanced settings | Method **POST**, **Use Thumbnails** on |
| Ignore Repeated Actions | On, so someone leaning on the button only posts once |

Use `https`, and don't leave the secret off the end.

### 4. Test it

1. **Test Alarm** in Protect sends a text post. It never includes a photo, so don't worry when one doesn't show up.
2. To test the photo without anyone at the door, send the sample visitor (or any JPEG of your own):
   ```bash
   npm run ring -- https://doorbell-slack.<your-subdomain>.workers.dev/<WEBHOOK_SECRET> samples/visitor.jpg
   ```
3. Then go ring the doorbell.

## Change the channel or the message

Invite the app to the new channel, update `SLACK_CHANNEL_ID` or `MESSAGE` in `wrangler.jsonc`, and run `npx wrangler deploy`. Nothing changes in UniFi. If you set things up in the dashboard, edit the same settings there instead.

## If something isn't working

Open the Worker in the Cloudflare dashboard, go to **Logs**, and ring again. Every ring writes one line.

| What you see | What to do |
|---|---|
| No log line at all | Protect isn't reaching the Worker. Check that the alarm is on and the URL has `https` and the right secret. |
| Text posts, but no photo, with `"hasThumbnail": false` | Turn on **Use Thumbnails** in the alarm. |
| `not_in_channel` | Invite the app to the channel. |
| `channel_not_found` | The channel ID is wrong. |
| `invalid_auth` | The bot token is wrong or was revoked. Reinstall the Slack app and run `npx wrangler secret put SLACK_BOT_TOKEN` again. |

## Good to know

- **The secret path is the password.** Anyone who has the full URL can post to your channel. To change it, set a new `WEBHOOK_SECRET` and update the alarm.
- **Photos only live in Slack.** The Worker never saves or logs them. How long they stick around depends on your workspace's retention settings, and depending on where you are, you may need a sign telling visitors they're on camera.
- **The rest of your network doesn't have to be UniFi.** The doorbell can live behind its own UniFi Cloud Gateway, plugged into whatever you already have. Give the gateway its own VLAN with internet access, and block that VLAN from reaching the rest of the office. If you add a PoE chime across the building, a second VLAN can carry the gateway's network over to it.
- **You don't need a drive in the gateway** for this to work. That's only for keeping recordings.

## Run the tests

```bash
npm test
```

They run the Worker against a stand in for Slack, so nothing real gets posted.

## License

[MIT](LICENSE). Built by [Matt Straub](https://mattstraub.com). Not affiliated with Ubiquiti, Slack, or Cloudflare.
