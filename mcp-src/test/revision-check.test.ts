import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { judgeIntegratedRevision, runningRevisionOf, scanIntegratedRevision } from '../src/revision-check.ts';
import { tempDir } from './support.ts';

async function repo(files: Record<string, string>): Promise<string> {
  const root = await tempDir('servexa-rev-');
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, text);
  }
  return root;
}

describe('scanIntegratedRevision', () => {
  it('finds the constant in the usual languages, and uses of it are not counted as assignments', async () => {
    const root = await repo({
      'src/client.ts': "export const SERVEXA_INTEGRATED_REVISION: number = 55;\nheaders['X-Servexa-Integrated-Revision'] = String(SERVEXA_INTEGRATED_REVISION);\n",
      'app/servexa.py': 'SERVEXA_INTEGRATED_REVISION = 55\n',
      'lib/Servexa.php': "<?php\ndefine('SERVEXA_INTEGRATED_REVISION', 55);\n",
      'src/Client.cs': 'public const int SERVEXA_INTEGRATED_REVISION = 55;\n',
    });
    const scan = await scanIntegratedRevision(root);
    assert.deepEqual(scan.constants.map((c) => [c.file, c.line, c.value]).sort(), [
      ['app/servexa.py', 1, 55],
      ['lib/Servexa.php', 2, 55],
      ['src/Client.cs', 1, 55],
      ['src/client.ts', 1, 55],
    ]);
    assert.deepEqual(scan.headerFiles, ['src/client.ts']);
  });

  it('skips node_modules, build output and tests', async () => {
    const root = await repo({
      'node_modules/x/index.js': 'const SERVEXA_INTEGRATED_REVISION = 1;',
      'dist/client.js': 'const SERVEXA_INTEGRATED_REVISION = 2;',
      'src/client.test.ts': 'const SERVEXA_INTEGRATED_REVISION = 3;',
      'src/client.ts': 'const SERVEXA_INTEGRATED_REVISION = 55;',
    });
    assert.deepEqual((await scanIntegratedRevision(root)).constants.map((c) => c.value), [55]);
  });

  it('flags a value read from the environment or written as a release version', async () => {
    const env = await scanIntegratedRevision(await repo({ 'src/a.ts': 'export const SERVEXA_INTEGRATED_REVISION = Number(process.env.SERVEXA_REV);' }));
    assert.deepEqual([env.constants[0].value, env.constants[0].fromEnvironment], [null, true]);
    const release = await scanIntegratedRevision(await repo({ 'src/a.ts': "export const SERVEXA_INTEGRATED_REVISION = 'v2.10.2';" }));
    assert.equal(release.constants[0].value, null);
  });
});

describe('judgeIntegratedRevision', () => {
  const scan = (constants: Array<{ value: number | null; fromEnvironment?: boolean }>, headerFiles = ['src/client.ts']) => ({
    constants: constants.map((c, i) => ({ file: `src/f${i}.ts`, line: 1, value: c.value, fromEnvironment: c.fromEnvironment ?? false })),
    headerFiles,
    filesScanned: 3,
    truncated: false,
  });
  const running = (revision: number | null, refused?: { value: string; at: string }) => ({
    revision,
    firstSeenAt: revision === null ? null : '2026-11-26T10:00:00.000Z',
    lastSeenAt: revision === null ? null : '2026-11-26T11:00:00.000Z',
    refusedValue: refused?.value ?? null,
    refusedAt: refused?.at ?? null,
  });
  const codes = (v: { problems: Array<{ code: string }> }) => v.problems.map((p) => p.code);

  it('is ok when the code sends the recorded revision and Servexa has seen it', () => {
    assert.equal(judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(55)).state, 'ok');
    assert.equal(judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(56)).state, 'ok', 'a later running revision is not a problem');
  });

  it('names what the code must change', () => {
    assert.deepEqual(codes(judgeIntegratedRevision(scan([], []), 55, null)), ['NO_CONSTANT', 'HEADER_NOT_SENT']);
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: 55 }, { value: 54 }]), 55, null)), ['SEVERAL_CONSTANTS']);
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: null, fromEnvironment: true }]), 55, null)), ['CONSTANT_FROM_ENVIRONMENT']);
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: null }]), 55, null)), ['CONSTANT_NOT_A_NUMBER']);
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: 54 }]), 55, null)), ['CONSTANT_DIFFERS_FROM_RECORD']);
    assert.equal(judgeIntegratedRevision(scan([{ value: 54 }]), 55, null).state, 'fix-in-code');
  });

  it('says deploy when the code is right but the running backend is silent, older or refused', () => {
    const silent = judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(null));
    assert.deepEqual([silent.state, codes(silent)], ['deploy', ['RUNNING_NOT_REPORTED']]);
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(53))), ['RUNNING_OLDER']);
    const refused = judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(55, { value: 'v2.10.2', at: '2026-11-26T12:00:00.000Z' }));
    assert.deepEqual([refused.state, codes(refused)], ['deploy', ['RUNNING_REFUSED']]);
    // A refusal older than the last accepted report is history, not a problem.
    assert.deepEqual(codes(judgeIntegratedRevision(scan([{ value: 55 }]), 55, running(55, { value: 'v2.10.2', at: '2026-11-26T09:00:00.000Z' }))), []);
  });

  it('cannot say anything about the running backend on an older Servexa', () => {
    assert.equal(judgeIntegratedRevision(scan([{ value: 55 }]), 55, null).state, 'ok');
    assert.equal(runningRevisionOf({ kind: 'servexa-integration-capabilities' }), null);
    assert.deepEqual(runningRevisionOf({ runningRevision: { revision: 55, lastSeenAt: 'x' } }), { revision: 55, firstSeenAt: null, lastSeenAt: 'x', refusedValue: null, refusedAt: null });
  });
});
