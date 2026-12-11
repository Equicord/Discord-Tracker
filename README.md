# discord-tracker

A Discord build tracker in TypeScript. It tracks Android through Google Play (including
split-APK downloads), iOS through the App Store and TestFlight, and the desktop app and web client
on stable, PTB and Canary.

| Route | Returns |
| --- | --- |
| `GET /index` | `{ "android": …, "ios": …, "desktop": … }`: all indexes below in one response |
| `GET /android/index` | latest release on each Google Play channel (version, date, size, target SDK, release notes). See [Android](#android) |
| `GET /android/download/{versionCode}/{split}` | 302 to the official Google Play download URL for that APK split (`base`, `config.en`, `config.xxhdpi`, `config.arm64_v8a`, …) |
| `GET /ios/index` | latest App Store release, latest TestFlight build, and whether the public TestFlight link has room. See [iOS](#ios) |
| `GET /ios/testflight/apps` | raw TestFlight `apps` response |
| `GET /desktop/index` | per desktop channel: web client build number and hash, and the app version and installer URL per platform and arch. See [Desktop](#desktop) |
| `GET /tracker/index` | version code per channel in the original `tracker.vendetta.rocks` format (`{"latest":{"alpha":353201,…}}`) |
| `GET /tracker/download/{v}/{split}` | alias of `/android/download/{v}/{split}` |

The `/tracker` aliases are API-compatible with `tracker.vendetta.rocks`, byte for byte, so existing
Vendetta-style managers can switch by pointing their tracker base URL at this server.

## Requirements

- Node.js **22.18+**. Development runs TypeScript directly through Node's built-in type
  stripping; production runs the `tsc` output.
- One Google account per release channel you want in the index (see [Google accounts](#google-accounts)).

## Quick start (no Google account needed)

```sh
pnpm install
pnpm mock-play          # terminal 1: fake Google Play, prints the env to use
```

Copy the printed variables into `.env` (see `.env.example`), then:

```sh
pnpm dev                # terminal 2: tracker with reload on change, http://localhost:8080
curl localhost:8080/index
curl -i localhost:8080/android/download/351011/config.arm64_v8a
```

## Configuration

All configuration is environment variables. `.env` is loaded automatically by `pnpm dev` and
`pnpm start`. See [.env.example](.env.example).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8080` / all interfaces | listener |
| `REDIRECT_URL` | unset → 404 | where paths outside `/index`, `/android`, `/ios`, `/tracker` redirect (the original: its landing site) |
| `DATA_DIR` | `./data` | persisted Google Play sessions and index |
| `GPLAY_{ALPHA,BETA,STABLE}_EMAIL` / `_AAS_TOKEN` | unset | Google account per channel |
| `DOWNLOAD_ACCOUNT` | `alpha`, else first configured | account used for all download lookups; `all` tries each configured account until one succeeds |
| `INDEX_POLL_INTERVAL_MINUTES` | `15` | Google Play polling interval |
| `MIN_VERSION_CODE` | `124205` | lowest downloadable code (same as the original) |
| `ALLOW_NON_REACT_NATIVE` | `false` | serve single-APK (Kotlin) builds as `base` instead of rejecting them |
| `DOWNLOAD_CACHE_TTL_HOURS` | `22` | reuse of successful delivery lookups |
| `DOWNLOAD_ERROR_TTL_MINUTES` | `15` | reuse of failed lookups |
| `GPLAY_API_BASE_URL` / `GPLAY_TIMEOUT_MS` | Google / `30000` | Google Play endpoint (override for testing) |
| `DESKTOP_ENABLED` | `true` | poll Discord for desktop and web builds |
| `DISCORD_API_URL` / `DESKTOP_TIMEOUT_MS` | `https://discord.com/api` / `30000` | Discord API used for installer lookups |

Configuration is validated at startup, and all problems are reported together.

### Google accounts

The index reports, per channel, the version Google Play offers to that channel's account. That means:

- **stable**: any Google account that isn't in a Discord testing programme.
- **beta**: opt in at <https://play.google.com/apps/testing/com.discord>.
- **alpha**: join the [discord-android-alpha-testers](https://groups.google.com/g/discord-android-alpha-testers/about)
  Google Group, then opt in at the same link.

Each account needs its **AAS token** (an Android master token, `aas_et/…`), the same credential
Aurora Store and gplayapi-based tools use. To create one:

```sh
pnpm aas-token alpha            # or beta / stable; optionally followed by the email
```

The command walks you through signing in at `accounts.google.com/EmbeddedSetup` and pasting the
one-time `oauth_token` cookie. It exchanges the cookie for an AAS token and writes
`GPLAY_<CHANNEL>_EMAIL` / `_AAS_TOKEN` into `.env` (creating it from `.env.example` if needed). It
then asks Google Play which Discord build the account is offered and warns if that isn't the
expected channel.

AAS tokens don't expire on a schedule. They are revoked by a password change, by removing the device
from the account's security page, or by Google's security checks; then rerun the command. Use
dedicated accounts. The token grants broad access to the account, so keep it only in `.env` or a
secret store, never in the repository. Sessions derived from it (OAuth token, GSF ID) are cached in
`DATA_DIR/sessions` with mode 0600, so restarts don't re-register devices.

Until a channel has been polled once it is `null` in `/android/index`, and `/tracker/index` answers
`503 index not ready` until all three are known (as the original's format has no way to say
"unknown"). Downloads work as soon as `DOWNLOAD_ACCOUNT` is configured.

Expired OAuth tokens are refreshed automatically. If Google invalidates a registered device (requests
keep failing even though credentials are valid), stop the server and delete `DATA_DIR/sessions` to
force a fresh device check-in.

> Automated access to Google Play may conflict with Google's Terms of Service. The original service
> works the same way. Deployment is your responsibility.

### Android

```jsonc
// GET /android/index  (a channel is null until polled; values as seen live 2026-10-28)
{
  "latest": {
    "alpha":  { "versionCode": 353201, "version": "353.1", "versionName": "353.1 - Alpha", "releasedAt": "2026-10-26",
                "fileSizeBytes": 198571382, "targetSdkVersion": 36, "releaseNotes": "We’ve been hard at work…" },
    "beta":   { "versionCode": 352110, "version": "352.10", … },
    "stable": { "versionCode": 350008, "version": "350.8", … }
  }
}
```

The details come from Google Play's app details for each channel's account. `releasedAt` is the day
of the Play Store update (Google doesn't report a time), `fileSizeBytes` is the download size Play
reports for the arm64 device profile, and `releaseNotes` is the "What's new" text converted to plain
text. Version codes only move forward; for the same code the details are refreshed on every poll.

### iOS

```jsonc
// GET /ios/index  (unknown values are null, never missing)
{
  "latest": {
    "appstore":   { "version": "351.0", "releasedAt": "2026-10-26T23:09:24Z", "minimumOsVersion": "16.0",
                    "fileSizeBytes": 255011840, "releaseNotes": "…" },
    "testflight": { "version": "352.0", "build": "118977", "releasedAt": "2026-10-24T23:38:00-07:00",
                    "expiresAt": "2027-01-22T22:38:00-08:00", "fileSizeBytes": 258427904, "whatsNew": "…" }
  },
  "testflight": { "joinUrl": "https://testflight.apple.com/join/gdE4pRzI", "status": "full", "checkedAt": "…" }
}
```

- **App Store**: Apple's public iTunes Lookup API with no credentials. A throwaway query parameter
  bypasses Apple's CDN cache, which otherwise serves lookups up to a day old.
- **TestFlight builds**: the private API the TestFlight app uses, authenticated with session
  headers captured from it (`TF_*`). If Apple answers 401/403
  the session has expired; recapture it as described in [docs/TESTFLIGHT.md](docs/TESTFLIGHT.md).
  The last known build keeps being served.
- **Join link status** (`open`, `full`, `closed`, `notfound`, `ratelimited`, `unknown`): read from
  the public join page.

Everything is polled every `INDEX_POLL_INTERVAL_MINUTES`, persisted to `DATA_DIR/ios-index.json`,
and only moves forward. Both iOS endpoints are public and served from the last poll, so requests
never reach Apple with the captured session.

### Desktop

```jsonc
// GET /desktop/index  (a value is null until polled; values as seen live 2026-11-26)
{
  "latest": {
    "stable": {
      "web":   { "buildNumber": 681625, "versionHash": "1e10484a…", "firstSeenAt": "2026-11-26T16:34:39.649Z" },
      "win": {
        "x64":   { "version": "1.0.9270", "url": "https://stable.dl2.discordapp.net/distro/app/stable/win/x64/1.0.9270/DiscordSetup.exe", "firstSeenAt": "…" },
        "arm64": { "version": "1.0.62", "url": "…/win/arm64/1.0.62/DiscordSetup.exe", "firstSeenAt": "…" }
      },
      "osx":   { "universal": { "version": "0.0.424", "url": "…/osx/universal/0.0.424/Discord.dmg", "firstSeenAt": "…" } },
      "linux": {
        "x64": {
          "version": "1.0.171",
          "url": "…/linux/x64/1.0.171/Discord.deb",
          "formats": {
            "deb": "…/linux/x64/1.0.171/Discord.deb",
            "tar.gz": "…/linux/x64/1.0.171/Discord.tar.gz",
            "rpm": "…/linux/x64/1.0.171/Discord.rpm",
            "pkg.tar.zst": "…/linux/x64/1.0.171/Discord.pkg.tar.zst"
          },
          "firstSeenAt": "…"
        }
      }
    },
    "ptb": { … },
    "canary": { … }
  },
  "phoenix": {
    "stable": {
      "win":   { "x64": { "version": "2.0.101321", "url": "https://dl.discordapp.net/distro/phoenix/stable/win/x64/2.0.101321/full.distro", "firstSeenAt": "…" }, "arm64": { … } },
      "osx":   { "x64": { … }, "arm64": { … } },
      "linux": { "x64": { … }, "arm64": null }
    },
    "ptb": { … },
    "canary": { … },
    "development": { … }
  }
}
```

- **Web client**: `BUILD_NUMBER` and `VERSION_HASH` from `window.GLOBAL_ENV` on
  `discord.com/app`, `ptb.discord.com/app` and `canary.discord.com/app`.
- **Desktop app**: the version in the URL that Discord's latest-installer endpoint
  (`/api/downloads/distributions/app/installers/latest`) redirects to, for Windows x64 and arm64,
  macOS and Linux x64. Discord's Intel and Apple Silicon Mac downloads are the same universal
  build. Discord has no Linux arm64 build.
- **Phoenix**: `full.host_version` and `full.url` from the Phoenix update manifest
  (`updates.discord.com/distributions/phoenix/manifests/latest`) for `stable`, `ptb`, `canary` and
  `development`, x64 and arm64 on every platform. Only `development` has a Linux arm64 build.

Discord reports no release time, so `firstSeenAt` is when this tracker first saw the build. Polled
every `INDEX_POLL_INTERVAL_MINUTES`, persisted to `DATA_DIR/desktop-index.json`, and only moves
forward.

### New-release notifications

With `NOTIFY_WEBHOOK_URL` and `NOTIFY_WEBHOOK_SECRET` set, every newly detected release is POSTed to
the URL right after the poll that found it. `NOTIFY_WEBHOOK_URL` can be a comma-separated list; every
URL gets the same signed body and has its own retry queue. That covers a new Android version code on any channel,
a new App Store version, a new TestFlight build, a new desktop app version per channel and platform,
a new Phoenix build per channel, platform and arch, and a new web build per channel:

```jsonc
// POST NOTIFY_WEBHOOK_URL
// X-Tracker-Event: android | appstore | testflight | desktop | phoenix | web
// X-Signature: sha256=<hex HMAC-SHA256 of the raw body, keyed with NOTIFY_WEBHOOK_SECRET>
{
  "id": "…uuid…",
  "sentAt": "2026-10-28T05:30:00.000Z",
  "event": { "type": "android", "channel": "stable", "release": { …as in /android/index… }, "previousVersionCode": 350008 }
  // or { "type": "appstore",   "release": {…}, "previousVersion": "351.0" }
  // or { "type": "testflight", "release": {…}, "previousBuild": "118977", "program": { "status": "full", … } }
  // or { "type": "desktop",    "channel": "canary", "platform": "win", "arch": "x64", "release": {…}, "previousVersion": "1.0.1363" }
  // or { "type": "phoenix",    "channel": "development", "platform": "linux", "arch": "arm64", "release": {…}, "previousVersion": "2.0.0" }
  // or { "type": "web",        "channel": "canary", "release": {…}, "previousBuildNumber": 681600 }
}
```

Deliveries go out in detection order and are retried with backoff (5 s, 30 s, 2 min, 10 min) on
network errors, 5xx, 408 and 429. Other 4xx responses are not retried. Delivery is at-least-once,
so receivers should dedupe; the event types are in `src/shared/events.ts`. The first poll on an
empty data directory announces every channel once.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | run from source with `--watch` |
| `pnpm build` / `pnpm start` | compile to `dist/` / run compiled output |
| `pnpm typecheck` / `pnpm lint` | strict `tsc` / `typescript-eslint` strict-type-checked |
| `pnpm check` | all of the above |
| `pnpm aas-token <channel> [email]` | create a channel account's AAS token and save it to `.env` |
| `pnpm mock-play` | fake Google Play with the original's build catalogue (try `aas-token` with cookie `oauth2_4/mock-alpha`) |
| `pnpm compare <urlA> <urlB>` | replay 75 recorded scenarios against two deployments and diff them |

## Deployment

```sh
pnpm install --frozen-lockfile && pnpm build
NODE_ENV=production node --env-file=.env dist/main.js
```

or with Docker (mount a volume for `/data`):

```sh
docker build -t discord-tracker .
docker run -p 8080:8080 -v tracker-data:/data --env-file .env discord-tracker
```

The process handles `SIGTERM`/`SIGINT` gracefully. Put TLS and HTTP/3 in a reverse proxy (the
original uses Caddy behind Cloudflare). There are no runtime dependencies beyond Node.

## Architecture

```text
src/
  main.ts                entry: config, start polling, listen, graceful shutdown
  app.ts                 wiring (accounts → resolver/index → HTTP)
  config.ts              env parsing + validation
  http/                  router, go-chi/cors-equivalent CORS, Go net/http-equivalent responses
  tracker/
    versionCode.ts       Atoi-compatible parsing, 124205 / release-type validation
    downloads.ts         DownloadResolver: per-(ABI, version) cache, coalescing, split selection
    versionIndex.ts      per-channel polling, monotonic, persisted
    playAccounts.ts      lazy per-(channel, ABI) Google Play sessions, persisted
    architectures.ts     split → device profile mapping
  ios/
    appStore.ts          iTunes Lookup (cache-busted)
    testFlight.ts        TestFlight app API client, join-page status
    iosIndex.ts          App Store / TestFlight polling, monotonic, persisted
  desktop/
    discord.ts           GLOBAL_ENV parsing, latest-installer lookup
    desktopIndex.ts      web and desktop polling, monotonic, persisted
  gplay/
    protobuf.ts          minimal strict proto2 wire codec
    messages.ts          typed encoders/decoders for the Play messages used
    client.ts            Google Play client (checkin, auth, toc, details, purchase/delivery)
    devices.ts           device profiles (from gplayapi-go)
  shared/                API types + runtime validation (tracker, android, ios, combined), shared by server and client
  client/trackerClient.ts typed client for any tracker deployment
scripts/                 mock-play (fake Google Play in lib/fakePlay.ts), compare
docs/                    TESTFLIGHT (recapturing the TestFlight session)
```

Design decisions:

- **No framework, no runtime dependencies.** The original's byte-level behaviour (Go `http.Error`,
  `http.Redirect`, chi 405s, go-chi/cors) is easiest to reproduce on `node:http`.
- **Hand-written protobuf codec** instead of a protobuf runtime plus a 27 KB schema. Only about ten
  messages are needed. It is strict about wire types, and it was cross-checked byte for byte against protobufjs.
- **Error messages match upstream verbatim** (`invalid version code`, `file not found`,
  `buy response is missing AppDeliveryData`, …), because clients surface them to users.

### Using the typed client

```ts
import { TrackerClient } from "./src/client/trackerClient.ts";

const tracker = new TrackerClient({ baseUrl: "https://your-tracker.example" });
const { android, ios } = await tracker.getIndex();         // runtime-validated
const stable = android.latest.stable;                       // null until polled
if (stable) console.log(stable.version, stable.releasedAt, ios.latest.appstore?.version);
const url = stable && await tracker.resolveDownload(stable.versionCode, "base");
```

## Known limitations

- Each channel reports what Google Play offers *that account*. During a staged rollout the stable
  account may still be offered the previous build (seen live: 350008 while the original reported 351011).
- Single process, in-memory delivery cache. Run one instance per data directory.
- How the original detects "non react native" builds is inferred (single-APK delivery).

## Credits

Device profiles, request headers and the protocol flow are ported from
[gplayapi-go](https://github.com/Juby210/gplayapi-go) (MIT), the library the original tracker is
built on. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

[GPL-3.0](LICENSE)
