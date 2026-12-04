import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/**
 * Does this repository really report the revision it was recorded at? Rule 12 of the skill: every integration-key request carries
 * `X-Servexa-Integrated-Revision: <n>` from ONE constant (`SERVEXA_INTEGRATED_REVISION`). `.servexa/integration.json` only says what the
 * plugin recorded; Servexa sees nothing until the deployed backend sends the header. This module looks for the constant and the header in
 * the source, and judges them against the recorded revision and what Servexa says the running backend reported.
 */

export const INTEGRATED_REVISION_HEADER = 'X-Servexa-Integrated-Revision';
export const INTEGRATED_REVISION_CONSTANT = 'SERVEXA_INTEGRATED_REVISION';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.php', '.rb', '.go', '.java', '.kt', '.cs', '.rs', '.ex', '.exs']);
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', 'vendor', 'coverage', '.servexa', '.venv', 'venv', '__pycache__', 'target', '.turbo', '.cache']);
const MAX_FILES = 8000;
const MAX_FILE_BYTES = 1024 * 1024;

export interface ConstantHit {
  file: string;
  line: number;
  /** The whole number assigned, or null when it is not a literal (an environment variable, another constant). */
  value: number | null;
  /** The right-hand side reads the environment (refused by rule 12). */
  fromEnvironment: boolean;
}

export interface RevisionScan {
  constants: ConstantHit[];
  /** Files that name the header (where the client adds it). */
  headerFiles: string[];
  filesScanned: number;
  /** The scan stopped at MAX_FILES: the result may be incomplete. */
  truncated: boolean;
}

/** What Servexa recorded from the running backend (GET /integrations/capabilities `runningRevision`); null = this Servexa does not say. */
export interface RunningRevision {
  revision: number | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  refusedValue: string | null;
  refusedAt: string | null;
}

const CONSTANT_LINE = new RegExp(`\\b${INTEGRATED_REVISION_CONSTANT}\\b\\s*(?::\\s*[\\w<>\\[\\]|]+\\s*)?(?:=(?!=)|:)\\s*(.+)`);
const DEFINE_LINE = new RegExp(`define\\(\\s*['"]${INTEGRATED_REVISION_CONSTANT}['"]\\s*,\\s*([^)]+)\\)`);
const ENV_READ = /process\.env|import\.meta\.env|os\.environ|os\.getenv|getenv\(|\bENV\[|System\.getenv|Environment\.GetEnvironmentVariable|env\(/;

function valueOf(rhs: string): { value: number | null; fromEnvironment: boolean } {
  const fromEnvironment = ENV_READ.test(rhs);
  const literal = rhs.trim().match(/^['"]?(\d+)['"]?\s*(?:[;,)]|as\b|$)/);
  return { value: !fromEnvironment && literal ? Number(literal[1]) : null, fromEnvironment };
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

/** Reads the source tree of `root` (never outside it; symbolic links are not followed). */
export async function scanIntegratedRevision(root: string): Promise<RevisionScan> {
  const constants: ConstantHit[] = [];
  const headerFiles: string[] = [];
  let filesScanned = 0;
  let truncated = false;
  const header = INTEGRATED_REVISION_HEADER.toLowerCase();

  const walk = async (dir: string): Promise<void> => {
    if (truncated) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(full);
        continue;
      }
      if (!entry.isFile() || !SOURCE_EXTENSIONS.has(extensionOf(entry.name)) || /\.(test|spec)\.[^.]+$/.test(entry.name)) continue;
      if (filesScanned >= MAX_FILES) {
        truncated = true;
        return;
      }
      filesScanned += 1;
      try {
        if ((await stat(full)).size > MAX_FILE_BYTES) continue;
        const text = await readFile(full, 'utf8');
        const rel = relative(root, full).split(sep).join('/');
        if (text.toLowerCase().includes(header)) headerFiles.push(rel);
        if (!text.includes(INTEGRATED_REVISION_CONSTANT)) continue;
        text.split(/\r?\n/).forEach((line, index) => {
          const match = line.match(DEFINE_LINE) ?? line.match(CONSTANT_LINE);
          if (!match) return;
          // A use (`String(SERVEXA_INTEGRATED_REVISION)`, `headers[h] = SERVEXA_INTEGRATED_REVISION`) is not an assignment of the constant.
          if (!DEFINE_LINE.test(line) && /[([=,]/.test(line.slice(0, line.indexOf(INTEGRATED_REVISION_CONSTANT)))) return;
          constants.push({ file: rel, line: index + 1, ...valueOf(match[1]) });
        });
      } catch {
        // unreadable file: skipped
      }
    }
  };
  await walk(root);
  return { constants, headerFiles: [...new Set(headerFiles)].sort(), filesScanned, truncated };
}

export type RevisionProblemCode =
  | 'NO_CONSTANT'
  | 'SEVERAL_CONSTANTS'
  | 'CONSTANT_FROM_ENVIRONMENT'
  | 'CONSTANT_NOT_A_NUMBER'
  | 'CONSTANT_DIFFERS_FROM_RECORD'
  | 'HEADER_NOT_SENT'
  | 'RUNNING_NOT_REPORTED'
  | 'RUNNING_OLDER'
  | 'RUNNING_REFUSED';

export interface RevisionProblem {
  code: RevisionProblemCode;
  /** fix-in-code: this repository must change; deploy: the code is right but the running backend does not say so yet; check: look at it. */
  kind: 'fix-in-code' | 'deploy' | 'check';
  message: string;
}

export interface RevisionVerdict {
  /** ok = the code reports the recorded revision and Servexa has seen it (or cannot say). */
  state: 'ok' | 'fix-in-code' | 'deploy';
  constant: ConstantHit | null;
  constants: ConstantHit[];
  headerFiles: string[];
  recordedRevision: number | null;
  running: RunningRevision | null;
  problems: RevisionProblem[];
  truncated: boolean;
}

export function judgeIntegratedRevision(scan: RevisionScan, recordedRevision: number | null, running: RunningRevision | null): RevisionVerdict {
  const problems: RevisionProblem[] = [];
  const literal = scan.constants.filter((hit) => hit.value !== null);
  const values = [...new Set(literal.map((hit) => hit.value))];
  const constant = literal[0] ?? scan.constants[0] ?? null;

  if (scan.constants.length === 0) {
    problems.push({ code: 'NO_CONSTANT', kind: 'fix-in-code', message: `No ${INTEGRATED_REVISION_CONSTANT} constant in the source: Servexa cannot learn which revision this code implements.` });
  } else {
    if (scan.constants.some((hit) => hit.fromEnvironment)) {
      problems.push({ code: 'CONSTANT_FROM_ENVIRONMENT', kind: 'fix-in-code', message: `${INTEGRATED_REVISION_CONSTANT} is read from the environment; it must be a number in the code, raised only in the change that implements that revision.` });
    } else if (literal.length === 0) {
      problems.push({ code: 'CONSTANT_NOT_A_NUMBER', kind: 'fix-in-code', message: `${INTEGRATED_REVISION_CONSTANT} is not set to a plain whole number (for example 55, never "v2.10.2").` });
    }
    if (values.length > 1) {
      problems.push({ code: 'SEVERAL_CONSTANTS', kind: 'fix-in-code', message: `${INTEGRATED_REVISION_CONSTANT} has different values in different places (${values.join(', ')}); keep ONE constant.` });
    }
    if (recordedRevision !== null && values.length === 1 && values[0] !== recordedRevision) {
      problems.push({ code: 'CONSTANT_DIFFERS_FROM_RECORD', kind: 'fix-in-code', message: `${INTEGRATED_REVISION_CONSTANT} is ${values[0]} but .servexa/integration.json records revision ${recordedRevision}.` });
    }
  }
  if (scan.headerFiles.length === 0) {
    problems.push({ code: 'HEADER_NOT_SENT', kind: 'fix-in-code', message: `No source file names the ${INTEGRATED_REVISION_HEADER} header: the integration-key requests do not send it.` });
  }

  const codeOk = problems.length === 0;
  if (running) {
    if (running.refusedValue && (!running.refusedAt || !running.lastSeenAt || running.refusedAt >= running.lastSeenAt)) {
      problems.push({ code: 'RUNNING_REFUSED', kind: codeOk ? 'deploy' : 'check', message: `Servexa refused the last value the running backend sent ("${running.refusedValue}"): it must be a released revision number.` });
    }
    const target = values.length === 1 ? values[0] : recordedRevision;
    if (running.revision === null) {
      problems.push({
        code: 'RUNNING_NOT_REPORTED',
        kind: codeOk ? 'deploy' : 'check',
        message: codeOk
          ? 'Servexa has not received the header from the running backend: deploy this code (the header goes with its next integration-key call).'
          : 'Servexa has not received the header from the running backend yet.',
      });
    } else if (target !== null && target !== undefined && running.revision < target) {
      problems.push({ code: 'RUNNING_OLDER', kind: codeOk ? 'deploy' : 'check', message: `The running backend reports revision ${running.revision}, older than ${target} in this code: deploy it.` });
    }
  }

  const state = problems.some((p) => p.kind === 'fix-in-code') ? 'fix-in-code' : problems.some((p) => p.kind === 'deploy') ? 'deploy' : 'ok';
  return { state, constant, constants: scan.constants, headerFiles: scan.headerFiles, recordedRevision, running, problems, truncated: scan.truncated };
}

/** Reads `runningRevision` out of a capabilities answer; null when this Servexa does not send it (an older deployment). */
export function runningRevisionOf(capabilities: unknown): RunningRevision | null {
  const value = (capabilities as { runningRevision?: unknown } | null)?.runningRevision;
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : null);
  return {
    revision: typeof v.revision === 'number' && Number.isInteger(v.revision) ? v.revision : null,
    firstSeenAt: str(v.firstSeenAt),
    lastSeenAt: str(v.lastSeenAt),
    refusedValue: str(v.refusedValue),
    refusedAt: str(v.refusedAt),
  };
}
