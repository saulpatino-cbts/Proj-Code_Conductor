import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_MIRROR } from '../../packages/apm-adapter/src/catalog.js';

// The README's "Privacy and telemetry" section (#268) makes promises about the code.
// These checks fail when the code stops matching them, so the disclosure is updated with it.
const root = process.cwd();
const files = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|js|mjs|cjs)$/.test(name) ? [path] : [];
});
// Every package with source is read; an unreadable tree fails the test instead of being skipped.
const sourceRoots = [join(root, 'apps/vscode/src'), ...readdirSync(join(root, 'packages')).map((name) => join(root, 'packages', name, 'src')).filter((directory) => existsSync(directory))];
const sources = sourceRoots.flatMap((directory) => files(directory))
  .map((path) => ({ path: path.slice(root.length + 1).split('\\').join('/'), text: readFileSync(path, 'utf8') }));

describe('privacy and telemetry disclosure (#268)', () => {
  it('reads every product source file', () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(sourceRoots.length).toBe(readdirSync(join(root, 'packages')).length + 1);
    expect(sources.some(({ path }) => path === 'packages/apm-adapter/src/catalog.ts')).toBe(true);
  });

  it('makes network requests only from the pack catalog', () => {
    const modules = '(node:)?(https?|http2|net|tls|dgram)|undici|axios|got|node-fetch|ws';
    const network = new RegExp(`from ['"](${modules})['"]|(require|import)\\(\\s*['"](${modules})['"]\\s*\\)|\\bfetch\\(|new WebSocket\\(|XMLHttpRequest`);
    expect(sources.filter(({ text }) => network.test(text)).map(({ path }) => path)).toEqual(['packages/apm-adapter/src/catalog.ts']);
  });

  it('sends the catalog request without credentials, to the repository the README names', () => {
    const catalog = sources.find(({ path }) => path === 'packages/apm-adapter/src/catalog.ts')!.text;
    expect(catalog).not.toMatch(/authorization|GITHUB_TOKEN|GH_TOKEN|bearer/i);
    // The source line itself, as written in catalog.ts (a template with the mirror constant), not an evaluated URL.
    const apiSource = ['https://api.github.com/repos/', '$', '{CATALOG_MIRROR}'].join('');
    expect(catalog).toContain(apiSource);
    // The allowlisted file talks to that one API and nothing else.
    expect([...catalog.matchAll(/https?:\/\/[^\s'"`]+/g)].map((match) => match[0])).toEqual([apiSource]);
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    expect(readme).toContain('## Privacy and telemetry');
    const section = readme.slice(readme.indexOf('## Privacy and telemetry'), readme.indexOf('\n## ', readme.indexOf('## Privacy and telemetry') + 5));
    for (const promise of ['sends no telemetry', '`api.github.com`', `\`${CATALOG_MIRROR}\``, 'unauthenticated `GET`', 'the only network request', 'Nothing goes out when the extension starts']) expect(section, promise).toContain(promise);
  });

  it('uses no telemetry API or analytics service', () => {
    const telemetry = /createTelemetryLogger|isTelemetryEnabled|onDidChangeTelemetryEnabled|TelemetryReporter|applicationinsights|@sentry\/|posthog|mixpanel|segment\.io/i;
    expect(sources.filter(({ text }) => telemetry.test(text)).map(({ path }) => path)).toEqual([]);
    for (const manifest of ['apps/vscode/package.json', 'packages/cli/package.json']) {
      const dependencies = Object.keys(JSON.parse(readFileSync(join(root, manifest), 'utf8')).dependencies ?? {});
      expect(dependencies.filter((name) => /telemetry|analytics|sentry|insights|posthog|mixpanel|segment/i.test(name)), manifest).toEqual([]);
    }
  });
});
