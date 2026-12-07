import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ServexaError } from './errors.ts';
import { registerSecrets } from './redact.ts';

/**
 * Which agent started this server. The Claude plugin starts it with no argument; the Codex plugin passes `--client=codex`.
 *
 * A docs token belongs to ONE Servexa application, so it is set per repository, never in the shell profile:
 * - Claude Code: `.claude/settings.local.json` > `env` (Claude Code puts it in this process's environment).
 * - Codex: `.codex/servexa.local.json` in the repository (read here, because Codex documents no per-project environment for a plugin's
 *   server). Environment variables that are set still win, so a shell or CI value overrides the file.
 * Both files hold secrets and are never committed.
 */
export type Client = 'claude' | 'codex';

let client: Client = 'claude';

export function setClient(value: Client): void {
  client = value;
}

export function currentClient(): Client {
  return client;
}

/** `--client=codex` (or SERVEXA_CLIENT=codex) selects Codex; anything else is Claude. */
export function clientFrom(args: string[], env: NodeJS.ProcessEnv): Client {
  const flag = args.find((arg) => arg.startsWith('--client='))?.slice('--client='.length);
  return (flag ?? env.SERVEXA_CLIENT)?.trim().toLowerCase() === 'codex' ? 'codex' : 'claude';
}

export const CODEX_CREDENTIALS_FILE = '.codex/servexa.local.json';
const CREDENTIAL_KEYS = ['SERVEXA_BASE_URL', 'SERVEXA_GUIDE_TOKEN', 'SERVEXA_API_KEY'] as const;
const MAX_CREDENTIALS_BYTES = 64 * 1024;

/** Where this repository's credentials are set, for hints. */
export function credentialHome(): string {
  return client === 'codex' ? `this repository's ${CODEX_CREDENTIALS_FILE} (never committed)` : "this repository's .claude/settings.local.json (env; never committed)";
}

export type CredentialSource = 'environment' | typeof CODEX_CREDENTIALS_FILE | 'none';

/**
 * The environment with this repository's Codex credentials file filled in for every key the environment leaves empty. For Claude, `env`
 * unchanged. A file that is a link, too large, not JSON or holds anything but strings for the known keys is refused rather than half-read.
 */
export function withLocalCredentials(env: NodeJS.ProcessEnv, workspace: string): { env: NodeJS.ProcessEnv; source: CredentialSource } {
  const fromEnv = CREDENTIAL_KEYS.some((key) => env[key]?.trim());
  if (client !== 'codex') return { env, source: fromEnv ? 'environment' : 'none' };
  const path = join(workspace, CODEX_CREDENTIALS_FILE);
  let info;
  try {
    info = lstatSync(path);
  } catch {
    return { env, source: fromEnv ? 'environment' : 'none' };
  }
  if (!info.isFile()) throw new ServexaError('NOT_CONFIGURED', `${CODEX_CREDENTIALS_FILE} must be a regular file (not a link or directory).`);
  if (info.size > MAX_CREDENTIALS_BYTES) throw new ServexaError('NOT_CONFIGURED', `${CODEX_CREDENTIALS_FILE} is too large to be a credentials file.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ServexaError('NOT_CONFIGURED', `${CODEX_CREDENTIALS_FILE} could not be read as JSON.`, {
      hint: 'It is a JSON object with SERVEXA_BASE_URL and SERVEXA_GUIDE_TOKEN (and optionally SERVEXA_API_KEY) as strings.',
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ServexaError('NOT_CONFIGURED', `${CODEX_CREDENTIALS_FILE} must hold a JSON object.`);
  const record = parsed as Record<string, unknown>;
  const merged: NodeJS.ProcessEnv = { ...env };
  let usedFile = false;
  for (const key of CREDENTIAL_KEYS) {
    const value = record[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') throw new ServexaError('NOT_CONFIGURED', `${key} in ${CODEX_CREDENTIALS_FILE} must be a string.`);
    if (env[key]?.trim()) continue;
    merged[key] = value;
    usedFile = true;
  }
  registerSecrets(merged.SERVEXA_GUIDE_TOKEN, merged.SERVEXA_API_KEY);
  return { env: merged, source: usedFile ? CODEX_CREDENTIALS_FILE : fromEnv ? 'environment' : 'none' };
}

/** How the user runs one of the plugin's workflows: `/servexa:setup` in Claude Code, the `$servexa-setup` skill in Codex. */
export function commandName(name: 'setup' | 'update' | 'status'): string {
  return client === 'codex' ? `$servexa-${name}` : `/servexa:${name}`;
}

/** The agent this plugin runs in, for messages. */
export function clientLabel(): string {
  return client === 'codex' ? 'Codex' : 'Claude';
}
