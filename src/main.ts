import { createApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { createLogger } from "./logger.ts";

const logger = createLogger("tracker");

async function main(): Promise<void> {
    const config = loadConfig(process.env);
    if (config.downloadAccounts.length === 0) {
        logger.warn("no GPLAY_*_EMAIL / GPLAY_*_AAS_TOKEN configured: downloads will fail and the index will not update");
    }

    const app = await createApp(config, logger);
    const stopPolling = app.startPolling();

    app.server.once("error", (error) => {
        logger.error(`server error: ${error.message}`);
        process.exit(1);
    });
    app.server.listen(config.port, config.host, () => {
        const address = app.server.address();
        const where = typeof address === "object" && address !== null ? `${address.address}:${address.port}` : String(address);
        logger.info(`listening on ${where}`);
    });

    const shutdown = (signal: string) => {
        logger.info(`received ${signal}, shutting down`);
        stopPolling();
        app.server.close(() => process.exit(0));
        app.server.closeIdleConnections();
        setTimeout(() => process.exit(0), 10_000).unref();
    };
    process.once("SIGINT", () => { shutdown("SIGINT"); });
    process.once("SIGTERM", () => { shutdown("SIGTERM"); });
}

main().catch((error: unknown) => {
    logger.error(error instanceof ConfigError ? error.message : `fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    process.exit(1);
});
