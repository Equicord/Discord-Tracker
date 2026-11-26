import { startFakePlay } from "./lib/fakePlay.ts";

const accounts = {
    alpha: { email: "alpha@example.test", aasToken: "aas_et/alpha", latestVersion: 353201 },
    beta: { email: "beta@example.test", aasToken: "aas_et/beta", latestVersion: 352110 },
    stable: { email: "stable@example.test", aasToken: "aas_et/stable", latestVersion: 351011 },
};

const play = await startFakePlay({
    accounts: Object.values(accounts),
    builds: [124205, 124206, 200013, 351011, 352110, 353200, 353201],
    singleApkBuilds: [126020, 126021],
    oauthCookies: Object.fromEntries(Object.entries(accounts).map(([channel, account]) => [`oauth2_4/mock-${channel}`, account.email])),
});

console.log(`fake Google Play listening at ${play.baseUrl}\n\nenvironment for the tracker:\n`);
console.log(`GPLAY_API_BASE_URL=${play.baseUrl}`);
for (const [channel, account] of Object.entries(accounts)) {
    console.log(`GPLAY_${channel.toUpperCase()}_EMAIL=${account.email}`);
    console.log(`GPLAY_${channel.toUpperCase()}_AAS_TOKEN=${account.aasToken}`);
}

process.once("SIGINT", () => { void play.close().then(() => process.exit(0)); });
