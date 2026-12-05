# Virtual Line

A virtual line anyone can open in seconds for office hours, the printer or advising. The owner creates a line and gets a QR code. People scan it, enter a name, and watch their place update live. The owner presses **Next**.

**Live demo:** https://d2gx1u52db8j16.cloudfront.net

Built for the Neumont Coding Jam, track *"The line is too long."*

## How it works

| Owner (`/`) | Participant (`join.html?h={hostId}` or `join.html?q={id}`, from the QR) |
|---|---|
| The home page explains the three steps; create a line and get a QR code, join link and **Copy link** | See how many are waiting and the estimated wait, enter a name, and get a ticket number |
| On a laptop or projector: the QR code on the left, and on the right who's being served, a **Next** button that names who it calls, waiting count, average wait and time per person, then the list of names with how long each has waited (people who join slide in) | See "N ahead of you" and about how long to go, then "You're next!", then **"It's your turn!"**, on a ticket stub that prints out when you join. A track shows the line: a dot for each person ahead, sliding to the front as they're called |
| **Next** calls the next person (skips anyone who left) | **Leave** at any time; your place survives a refresh |
| | **I'm done** when it's your turn calls the next person up |
| | A chime, vibration and notification when you're next and when it's your turn; the tab icon shows your place. With **push notifications** they arrive even with the page closed or the phone locked (on iPhone, once the page is added to the Home Screen) |
| | **Punch the ticket** while you wait: tap each circle as its ring closes in; it speeds up until you miss three (best score kept on the device) |
| **Close** stops new joins; Next still serves the line | Updates arrive live; no refresh needed, including "line closed" |
| **Start another line** ends this one first (after a confirm); lines also end 8 h after creation | An ended line shows "This line has ended." to everyone still in it |

**Wait estimate:** `avgServeSeconds` is how long each person has taken at the front, averaged over the last 5 handoffs. A gap starts once the next person could have been called (the one before was called and they had joined), so time with nobody waiting doesn't count. The page shows (people ahead + ½) × that, since whoever is at the front is about halfway done on average.

**Host links (one QR code for every line):** the first line you create on a device also creates a **host**: a permanent join link, `join.html?h={hostId}`, that always opens whichever line you have open. Print the QR code once and reuse it. Opening a new line on your link ends the one before it, and anyone whose page is still on the old line is moved to the new one by itself. While a line is open on your link, the home page offers a separate one-off line with its own QR code instead (say, a second "Printer" line). To run your lines from another device, copy your **private host link** (`/#host={id}&key={hostToken}`) and open it there.

There are no passwords. Creating a host returns a random **host token**, creating a line returns a random **owner token**, and joining returns a random **entry token**. Each stays in that browser's `localStorage` and is sent as a header to prove who you are. A device with the host token can get the owner token of the line open on its link, which is how a second device manages it.

## Architecture

```mermaid
flowchart LR
    Phone["Participant phone<br/>join.html"] --> CF["CloudFront + S3<br/>static site"]
    Laptop["Owner laptop<br/>index.html"] --> CF
    Phone --> API["HTTP API"]
    Laptop --> API
    API --> L["Lambda handlers<br/>Node.js 22"]
    L --> DB[("DynamoDB<br/>single table")]
    L -->|postToConnection| WS["WebSocket API"]
    L -->|Web Push| PS["Browser push services<br/>Google · Mozilla · Apple · Microsoft"]
    PS -->|"your turn"| Phone
    WS -->|changed| Phone
    WS -->|changed| Laptop
    EB["EventBridge<br/>every 15 min"] --> CE["closeExpired"]
    CE --> DB
```

- **AWS SAM** template (`template.yaml`) for everything. The same template deploys to AWS and to the LocalEmu emulator.
- **Node.js 22 Lambdas** using the AWS SDK v3 bundled in the runtime, plus one npm package, [`web-push`](https://github.com/web-push-libs/web-push) (pinned in `src/package.json`), which `sam build` installs.
- **One DynamoDB table**, on-demand billing, TTL on `ttl`.
- **HTTP API** for requests (CORS configured in the template) and a **WebSocket API** for push.
- **Static frontend:** plain HTML, CSS and JS with no framework or build step, on a private S3 bucket behind CloudFront (Origin Access Control).

### Data model

Everything for a line lives in one partition, so one Query returns the line, its tickets and its open connections.

| PK | SK | Attributes |
|---|---|---|
| `HOST#{id}` | `META` | hostToken, queueId (the line its link points at), createdAt; no ttl: the link is permanent |
| `QUEUE#{id}` | `META` | name, ownerToken, status (`open`/`closed`/`ended`), closesAt, endedAt, nextTicket, nowServing, hostId (if opened on a host link) |
| `QUEUE#{id}` | `TICKET#000042` | ticket, name, status (`waiting`/`served`/`done`/`left`), entryToken, joinedAt, servedAt, doneAt, ttl (24 h), pushSubscription (`{endpoint, keys}`), alerted (`next`/`turn`: push alerts already sent) |
| `QUEUE#{id}` | `CONN#{connectionId}` | ttl (2 h) |
| `CONN#{connectionId}` | `META` | queueId (reverse lookup for `$disconnect`), ttl |
| `CONFIG` | `VAPID` | publicKey, privateKey, createdAt: the Web Push key pair, made on first use |

Ticket numbers are zero-padded so DynamoDB's string sort matches numeric order.

### API

| Method & path | Auth | Body | Result |
|---|---|---|---|
| `POST /hosts` | none | | `201 {id, hostToken}` |
| `GET /hosts/{id}` | optional `x-host-token` | | `200 {id, queueId, name, status}`: `queueId` is the open line or `null`; `name`/`status` are the latest line's. With the host token, also that line's `ownerToken` · `404` unknown |
| `POST /queues` | none, or `x-host-token` with `hostId` | `{name, hostId?}` (name 1–60 chars) | `201 {id, ownerToken, name, closesAt, hostId?}` (ends after 8 h) · `403` wrong host token · `409` the link changed meanwhile |
| `GET /queues/{id}` | optional `x-owner-token` | | `200 {id, name, status, closesAt, nowServing, servingDone, waiting:[{ticket}], avgServeSeconds}`; with the owner token, also each waiting person's `name` and `joinedAt`, plus `servingName`, `avgWaitSeconds` and `hostId`. Everyone gets `pushKey`, the public key a browser subscribes to push with |
| `POST /queues/{id}/join` | none | `{name}` (1–40 chars) | `201 {ticket, entryToken}` · `404` unknown · `409` closed |
| `POST /queues/{id}/leave` | `x-entry-token` | `{ticket}` | `200` · `403` wrong token or no longer waiting |
| `POST /queues/{id}/push` | `x-entry-token` | `{ticket, subscription: {endpoint, keys: {p256dh, auth}}}`: from `pushManager.subscribe()` | `200` · `400` endpoint isn't a browser push service, or bad keys · `403` wrong token or no longer waiting |
| `POST /queues/{id}/next` | `x-owner-token` | `{from}`: the `nowServing` on screen | `200 {nowServing, name}` · `409` nobody waiting / line already moved |
| `POST /queues/{id}/done` | `x-entry-token` | `{ticket}`: must be `nowServing` | `200 {ticket, status: "done", nowServing}` · `403` wrong token or already done · `409` not your turn / line just changed |
| `POST /queues/{id}/close` | `x-owner-token` | | `200 {status: "closed"}` · `409` ended |
| `POST /queues/{id}/end` | `x-owner-token` | | `200 {status: "ended"}`: no joins, Next or Done after this |

WebSocket: connect to `wss://…/live?queueId={id}`. After every join, leave, next, done, close and end (including scheduled auto-ends), the server pushes `{"type":"changed"}`, and pages re-fetch with `GET`.

## Correctness under concurrency

- **Unique tickets:** join is a single `UpdateItem` that does `ADD nextTicket 1` with the condition `status = open`, returning the new value. The increment and the read are one atomic operation, so 50 simultaneous joins got 50 unique, consecutive numbers.
- **Next never skips anyone:**
  - The owner page sends the `nowServing` it's showing (`from`), and the handler refuses with a 409 if the line has already moved. That catches a double-click or a stale second tab.
  - The write is a `TransactWriteItems` with two conditions: `nowServing` is unchanged (catching overlapping requests), and the ticket is still `waiting` (catching someone leaving mid-Next).
  - Either both writes apply or neither does.
- **Leave** is one conditional update: the entry token must match and the ticket must still be waiting.
- **Done** is one transaction: the entry token must match, the ticket must still be `served`, and `nowServing` must still be that ticket. If anyone is waiting, the same transaction calls them up using the same two conditional writes as Next, so a participant pressing Done and the owner pressing Next at the same moment can't skip anyone.
- **One line per host link:** opening a line on a link is one `TransactWriteItems`: create the line, point the link at it (on the condition that it still points where the handler read it), and end the line it pointed at before. Two devices opening a line at the same moment get one `201` and one `409`, and the loser leaves nothing behind.
- **Lines auto-end:** a scheduled Lambda scans for open or closed lines past `closesAt` and ends each with a conditional update, so it never double-counts a line the owner just ended. Each line it ends gets a broadcast, so open pages show it right away.

## Security notes

- Tokens are 192 random bits. Owner and host tokens are compared with `crypto.timingSafeEqual`.
- The private host link carries its key in the URL `#fragment`, which browsers never send to a server. The page checks that the key works, saves it, and wipes it from the address bar and history, so a link cut short in copying can't replace a working one.
- Responses are built from explicit allowlists, so tokens never leave the server. Names go only to the owner.
- Every value from the API is written to the page with `textContent`, never `innerHTML`.
- CORS allows `*`, which is safe here because auth uses custom headers, not cookies.
- The QR library is pinned to an exact version and loaded with Subresource Integrity (`integrity="sha384-…"`).
- The server posts each push to the endpoint a browser gave it, so `savePush` only accepts `https` endpoints on the browsers' push services (`googleapis.com`, `google.com`, `push.services.mozilla.com`, `push.apple.com`, `notify.windows.com` and their subdomains). Anything else, such as `localhost`, `169.254.169.254` or `fcm.googleapis.com.evil.example`, is refused, so a page can't make our Lambda call a site of its choosing.
- The VAPID private key lives in the table next to the subscriptions it signs for. Anyone who could read it could already read every entry and owner token there, so it adds no new exposure, and a deploy needs no secret set up by hand.
- CI holds no AWS keys. GitHub Actions assumes `github-deploy-virtual-line` through OIDC, and the trust policy only accepts `main` of this repo, using GitHub's immutable `owner@id/repo@id` subject. That role has `PowerUserAccess` plus IAM rights only on `virtual-line-*` roles, and it can't modify itself.

## Live updates and resilience

- Pages poll `GET` every 3 s and also subscribe to the WebSocket. A push triggers an immediate re-fetch, so updates usually land in about 150–450 ms.
- The participant page shows a **Live** marker while the WebSocket is connected, so people know they don't need to refresh.
- `broadcast()` never fails the write that triggered it. Each push is attempted once, `410 Gone` connections are deleted, and other errors are logged.
- Participant alerts (`site/alerts.js`) fire when the line moves while the page is open: generated Web Audio tones, `navigator.vibrate`, and a system notification when the tab is in the background (through a tiny service worker, `site/sw.js`, because Android Chrome requires one). Browsers only allow sound and notifications after a tap, so the Join tap unlocks them; after a reload a "Turn on sound and alerts" button does.
- **Push notifications** reach a closed tab or a locked phone. Once notifications are allowed, the page subscribes with the server's `pushKey` and saves the subscription on its ticket (`POST /queues/{id}/push`). After Next, I'm done or Leave, `notifyFront()` (`src/push.mjs`) sends "It's your turn!" to the person called and "You're next" to whoever is now at the front, through the `web-push` package (VAPID-signed, `aes128gcm`-encrypted, TTL 15 min, urgency high). Before sending, it claims the alert on the ticket with a conditional write, so each one goes out at most once even when two Lambdas handle overlapping changes. `404`/`410` from the push service deletes the subscription. `site/sw.js` shows the push, and with push on the page skips its own system notification so the alert doesn't ring twice. iPhone and iPad allow push only for pages added to the Home Screen (iOS 16.4+), so on iPhone the join form suggests doing that first.
- `site/api.js` retries `503` responses (Lambda throttling: the handler never ran, so a retry can't duplicate a ticket) with exponential backoff and jitter, up to about 8 s.

## Observability

Handlers write CloudWatch **Embedded Metric Format** lines to stdout: `QueuesCreated`, `Joins`, `Leaves`, `Served`, `SelfDone`, `WaitSeconds`, `QueuesEnded`, `QueuesAutoEnded`, `HostsCreated`, `PushSent` and `PushFailed`, in namespace `VirtualLine`. The `virtual-line` CloudWatch dashboard, defined in the template, charts them alongside API request and error counts and Lambda throttles.

## Project layout

```
.github/workflows/deploy.yml   CI: deploy main to AWS via OIDC
infra/github-oidc.yaml         one-time setup: GitHub OIDC provider + deploy role
template.yaml                  the whole app (SAM)
samconfig.toml                 deploy settings for the local and aws targets
scripts/deploy.sh              sam build + deploy, write site/config.js, sync site/ to S3
src/                           Lambda handlers + shared.mjs (DynamoDB client, auth, metrics, broadcast, push key)
                               push.mjs (who to alert, and sending), package.json (web-push)
site/                          index.html + owner.js (owner), join.html + join.js (participant),
                               api.js (fetch + retry + WebSocket), alerts.js + sw.js (alerts),
                               game.js (waiting game), track.js (the line drawn as a row), style.css,
                               manifest.json + icon.svg/PNGs (Home Screen), fonts/ (Barlow)
```

## Deploying

**CI (normal path):** every push to `main` runs `.github/workflows/deploy.yml`, which assumes the deploy role and runs `scripts/deploy.sh aws`.

**One-time setup** for a new AWS account:

```bash
aws cloudformation deploy --template-file infra/github-oidc.yaml \
  --stack-name github-deploy-virtual-line --capabilities CAPABILITY_NAMED_IAM
gh variable set AWS_DEPLOY_ROLE_ARN --body "<RoleArn output from the stack>"
```

Update the `sub` condition in `infra/github-oidc.yaml` to match your repository first. Check `gh api repos/{owner}/{repo}/actions/oidc/customization/sub` to see whether it uses the immutable format.

**Manual deploy** (needs AWS credentials, e.g. `aws login`, plus the AWS SAM CLI):

```bash
scripts/deploy.sh aws
```

It builds the stack (`sam build` installs `web-push` into each function), deploys it, writes `site/config.js` with the API and WebSocket URLs, syncs `site/` to S3, and prints the site URL.

## Local development

```bash
pipx install --python 3.13 --fetch-python=missing localemu   # localemu 1.4 doesn't resolve on Python 3.14
localemu start -d
scripts/deploy.sh local
```

LocalEmu deploys the table, Lambdas and bucket, but its CloudFormation **doesn't create API Gateway v2 (HTTP or WebSocket) APIs**. Use it to exercise handlers against its DynamoDB (`AWS_ENDPOINT_URL=http://localhost:4566`), and do integration testing on AWS.

To preview the frontend against the deployed API, run `python3 -m http.server -d site 8000`. After any AWS deploy, `site/config.js` points at the live API.

## Known limitations

- New AWS accounts start with 10 concurrent Lambdas. Bursts beyond that are throttled and retried by the pages; request a quota increase for real events.
- Push on iPhone and iPad needs the page added to the Home Screen first; a Safari tab can't receive push.
- There's no committed test suite yet. Changes were verified with scripts against LocalEmu and the live API; see each PR's *Evidence* section.

## Credits

- Colors: Neumont University's yellow (`#ffdd00`) and greys, as used on neumont.edu. Layout (flat square panels and header bars) first inspired by *Ordered Zen* (CSS Zen Garden #133) by Steve Smith; the CSS is original.
- Font: [Barlow](https://github.com/jpt/barlow) (SIL Open Font License, `site/fonts/OFL.txt`) by Jeremy Tribby, a free DIN-style face. Devices that have DIN 2014 installed use it instead.
- QR codes: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) by Kazuhiko Arase.
