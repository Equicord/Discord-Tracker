import { existsSync } from "fs";
import { readFile, writeFile } from "fs/promises";
import { resolve } from "path";
import { createInterface } from "readline/promises";
import { checkInDevice, DEFAULT_GOOGLE_PLAY_BASE_URL, exchangeOAuthCookie, GooglePlayClient, type PlayTransport } from "../src/gplay/client.ts";
import { pixel3a } from "../src/gplay/devices.ts";
import { RELEASE_CHANNELS, type ReleaseChannel, releaseChannelOf } from "../src/shared/tracker.ts";
import { maskSecret, upsertEnvValue } from "./lib/envFile.ts";

const DISCORD_PACKAGE = "com.discord";
const ENV_FILE = resolve(".env");
const ENV_EXAMPLE = resolve(".env.example");

const [channelArg, emailArg] = process.argv.slice(2).filter((arg, index) => !(index === 0 && arg === "--"));
const channel = RELEASE_CHANNELS.find((c) => c === channelArg);
if (channel === undefined) {
    console.error("usage: pnpm aas-token <alpha|beta|stable> [email]");
    process.exit(2);
}

const prefix = `GPLAY_${channel.toUpperCase()}`;
const transport: PlayTransport = {
    baseUrl: process.env["GPLAY_API_BASE_URL"]?.trim() || DEFAULT_GOOGLE_PLAY_BASE_URL,
    timeoutMs: 30_000,
};

const rl = createInterface({ input: process.stdin, output: process.stdout });
try {
    const email = (emailArg ?? process.env[`${prefix}_EMAIL`]?.trim()) || (await rl.question(`Google account email for ${channel}: `)).trim();
    if (!email.includes("@")) throw new Error(`"${email}" doesn't look like an email address`);

    console.log(`
Sign in as ${email}:
  1. Open a private/incognito window (so no other Google account is signed in) and go to
       https://accounts.google.com/EmbeddedSetup
  2. Sign in and accept the terms. The page may keep loading afterwards; that's fine.
  3. Open DevTools (F12) > Application > Cookies > https://accounts.google.com
     and copy the value of the "oauth_token" cookie (it starts with "oauth2_4/").
  The cookie works once and expires within minutes, so paste it promptly.
`);
    const cookie = (await rl.question("oauth_token: ")).trim().replace(/^"|"$/g, "");
    if (!cookie.startsWith("oauth2_4/")) throw new Error('that doesn\'t look like an oauth_token cookie (expected "oauth2_4/...")');

    console.log("\nRegistering a device with Google...");
    const { gsfId } = await checkInDevice(pixel3a, transport);
    console.log("Exchanging the cookie for an AAS token...");
    const aasToken = await exchangeOAuthCookie({ email, oauthToken: cookie, gsfId, transport });

    let env = existsSync(ENV_FILE) ? await readFile(ENV_FILE, "utf8") : existsSync(ENV_EXAMPLE) ? await readFile(ENV_EXAMPLE, "utf8") : "";
    env = upsertEnvValue(env, `${prefix}_EMAIL`, email);
    env = upsertEnvValue(env, `${prefix}_AAS_TOKEN`, aasToken);
    await writeFile(ENV_FILE, env, { mode: 0o600 });
    console.log(`Saved ${prefix}_AAS_TOKEN=${maskSecret(aasToken)} to ${ENV_FILE}`);

    await verify(channel, email, aasToken);
} catch (error) {
    console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof Error && error.message.includes("BadAuthentication")) {
        console.error("The cookie was probably expired or already used. Sign in again for a fresh one and retry.");
    }
    process.exitCode = 1;
} finally {
    rl.close();
}

async function verify(expected: ReleaseChannel, email: string, aasToken: string): Promise<void> {
    console.log("\nChecking the token with Google Play...");
    try {
        const client = await GooglePlayClient.login({ credentials: { email, aasToken }, device: pixel3a, transport });
        const { versionCode, versionName } = await client.getAppDetails(DISCORD_PACKAGE);
        const offered = releaseChannelOf(versionCode);
        console.log(`Google Play offers this account Discord ${versionName ?? versionCode} (${versionCode}, ${offered ?? "unknown"} track).`);
        if (offered !== expected) {
            console.warn(
                expected === "stable"
                    ? "Warning: expected the stable track. Leave Discord's testing programmes with this account: https://play.google.com/apps/testing/com.discord"
                    : `Warning: expected the ${expected} track. Enrolment can take a while to apply after joining; ` +
                      "otherwise check the account is opted in at https://play.google.com/apps/testing/com.discord",
            );
        }
    } catch (error) {
        console.warn(`The token was saved, but Google Play rejected it: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}
