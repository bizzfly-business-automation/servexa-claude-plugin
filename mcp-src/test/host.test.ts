import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { runCheck } from '../src/check.ts';
import { CODEX_CREDENTIALS_FILE, clientFrom, commandName, credentialHome, setClient, withLocalCredentials } from '../src/host.ts';
import { redact } from '../src/redact.ts';
import { toolByName } from '../src/tools.ts';
import type { ToolContext } from '../src/tools.ts';
import { TOKEN, contractHandler, makeAnswer, startFake, tempDir } from './support.ts';

const call = async (name: string, args: Record<string, unknown>, context: ToolContext): Promise<any> => toolByName(name)!.handler(args, context);

async function writeCredentials(workspace: string, value: unknown): Promise<void> {
  await mkdir(join(workspace, '.codex'), { recursive: true });
  await writeFile(join(workspace, CODEX_CREDENTIALS_FILE), typeof value === 'string' ? value : JSON.stringify(value));
}

afterEach(() => setClient('claude'));

describe('which agent started the server', () => {
  it('is Codex only for --client=codex or SERVEXA_CLIENT=codex', () => {
    assert.equal(clientFrom([], {}), 'claude');
    assert.equal(clientFrom(['--client=codex'], {}), 'codex');
    assert.equal(clientFrom(['--client=CODEX'], {}), 'codex');
    assert.equal(clientFrom([], { SERVEXA_CLIENT: 'codex' }), 'codex');
    assert.equal(clientFrom(['--client=claude'], { SERVEXA_CLIENT: 'codex' }), 'claude', 'the flag wins');
    assert.equal(clientFrom(['--client=other'], {}), 'claude');
  });

  it('names the credentials file and the commands of that agent', () => {
    assert.match(credentialHome(), /\.claude\/settings\.local\.json/);
    assert.equal(commandName('setup'), '/servexa:setup');
    setClient('codex');
    assert.match(credentialHome(), /\.codex\/servexa\.local\.json/);
    assert.equal(commandName('update'), '$servexa-update');
  });
});

describe('the Codex per-repository credentials file', () => {
  it('is ignored for Claude', async () => {
    const workspace = await tempDir();
    await writeCredentials(workspace, { SERVEXA_GUIDE_TOKEN: TOKEN });
    const { env, source } = withLocalCredentials({}, workspace);
    assert.equal(env.SERVEXA_GUIDE_TOKEN, undefined);
    assert.equal(source, 'none');
  });

  it('fills what the environment leaves empty; a set environment variable wins', async () => {
    setClient('codex');
    const workspace = await tempDir();
    assert.equal(withLocalCredentials({}, workspace).source, 'none', 'no file: nothing to read');
    await writeCredentials(workspace, { SERVEXA_BASE_URL: 'https://file.example/api/v1', SERVEXA_GUIDE_TOKEN: TOKEN, other: 1 });
    const filled = withLocalCredentials({ PATH: 'x' }, workspace);
    assert.equal(filled.source, CODEX_CREDENTIALS_FILE);
    assert.equal(filled.env.SERVEXA_BASE_URL, 'https://file.example/api/v1');
    assert.equal(filled.env.SERVEXA_GUIDE_TOKEN, TOKEN);
    assert.equal(filled.env.other, undefined, 'only the known keys are taken');
    assert.equal(filled.env.PATH, 'x');
    const env = withLocalCredentials({ SERVEXA_BASE_URL: 'https://env.example/api/v1', SERVEXA_GUIDE_TOKEN: 'sgt_env' }, workspace);
    assert.equal(env.env.SERVEXA_BASE_URL, 'https://env.example/api/v1');
    assert.equal(env.env.SERVEXA_GUIDE_TOKEN, 'sgt_env');
    assert.equal(env.source, 'environment');
    // The token read from the file is redacted like one from the environment, whatever its shape.
    await writeCredentials(workspace, { SERVEXA_BASE_URL: 'https://file.example/api/v1', SERVEXA_GUIDE_TOKEN: 'sgt-odd-shaped-secret-value' });
    withLocalCredentials({}, workspace);
    assert.equal(redact('x sgt-odd-shaped-secret-value y'), 'x [redacted-token] y');
  });

  it('refuses a file it cannot read safely instead of half-reading it', async () => {
    setClient('codex');
    const workspace = await tempDir();
    await writeCredentials(workspace, 'not json');
    assert.throws(() => withLocalCredentials({}, workspace), { code: 'NOT_CONFIGURED', message: /could not be read as JSON/ });
    await writeCredentials(workspace, ['SERVEXA_GUIDE_TOKEN']);
    assert.throws(() => withLocalCredentials({}, workspace), { code: 'NOT_CONFIGURED', message: /JSON object/ });
    await writeCredentials(workspace, { SERVEXA_GUIDE_TOKEN: 42 });
    assert.throws(() => withLocalCredentials({}, workspace), { code: 'NOT_CONFIGURED', message: /must be a string/ });
    const dirAsFile = await tempDir();
    await mkdir(join(dirAsFile, CODEX_CREDENTIALS_FILE), { recursive: true });
    assert.throws(() => withLocalCredentials({}, dirAsFile), { code: 'NOT_CONFIGURED', message: /regular file/ });
  });

  it('lets servexa_status run from the file, and says where credentials came from and which directory is the repository', async () => {
    setClient('codex');
    const workspace = await tempDir();
    const missing = await call('servexa_status', {}, { env: {}, workspace });
    assert.equal(missing.configured, false);
    assert.equal(missing.workspace, workspace);
    assert.match(missing.credentialsFile, /\.codex\/servexa\.local\.json/);

    const fake = await startFake(contractHandler(() => makeAnswer()));
    try {
      await writeCredentials(workspace, { SERVEXA_BASE_URL: fake.url, SERVEXA_GUIDE_TOKEN: TOKEN });
      const env = { SERVEXA_MCP_CACHE_DIR: await tempDir('servexa-cache-') };
      const status = await call('servexa_status', {}, { env, workspace });
      assert.equal(status.configured, true);
      assert.equal(status.server.credentialSource, CODEX_CREDENTIALS_FILE);
      assert.equal(status.workspace, workspace);
      assert.ok(!JSON.stringify(status).includes(TOKEN));
      // --check reads the same file, and names the Codex skills.
      const check = await runCheck({ ...env, SERVEXA_PROJECT_DIR: workspace });
      assert.equal(check.report.code, 'NOT_RECORDED');
      assert.match(String(check.report.message), /\$servexa-setup/);
    } finally {
      await fake.close();
    }
  });
});
