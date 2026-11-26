export function upsertEnvValue(text: string, key: string, value: string): string {
    if (/[\r\n]/.test(value)) throw new Error(`${key} must be a single line`);
    const lines = text.split(/\r?\n/);
    const index = lines.findIndex((line) => line.trimStart().startsWith(`${key}=`));
    if (index === -1) {
        if (lines.at(-1) === "") lines.pop();
        lines.push(`${key}=${value}`, "");
    } else {
        lines[index] = `${key}=${value}`;
    }
    return lines.join("\n");
}

export function maskSecret(secret: string): string {
    const prefix = secret.slice(0, secret.indexOf("/") + 1);
    return secret.length <= prefix.length + 8 ? `${prefix}…` : `${prefix}${secret.slice(prefix.length, prefix.length + 4)}…${secret.slice(-4)}`;
}
