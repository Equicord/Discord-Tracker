export interface Logger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}

export function createLogger(prefix: string): Logger {
    const format = (message: string) => `${new Date().toISOString()} [${prefix}] ${message}`;
    return {
        info: (message) => { console.log(format(message)); },
        warn: (message) => { console.warn(format(message)); },
        error: (message) => { console.error(format(message)); },
    };
}

export const silentLogger: Logger = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
};
