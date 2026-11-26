import type { Logger } from "./logger.ts";

export function startPolling(task: () => Promise<void>, intervalMs: number, logger: Logger, label: string): () => void {
    let timer: NodeJS.Timeout | undefined;
    let stopped = false;
    const tick = async () => {
        await task().catch((error: unknown) => {
            logger.error(`${label} failed: ${error instanceof Error ? error.message : String(error)}`);
        });
        if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
    };
    void tick();
    return () => {
        stopped = true;
        clearTimeout(timer);
    };
}
