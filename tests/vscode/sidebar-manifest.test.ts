import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type WelcomeView = { view: string; when: string; contents: string };
const manifest = JSON.parse(readFileSync(new URL('../../apps/vscode/package.json', import.meta.url), 'utf8')) as {
  contributes?: { viewsWelcome?: WelcomeView[]; views?: Record<string, Array<{ id: string }>> };
};

describe('sidebar first-use guidance', () => {
  it('opens the sidebar on the Overview (#138)', () => {
    expect(manifest.contributes?.views?.codeConductor?.map((view) => view.id)).toEqual(['codeConductor.overview', 'codeConductor.runs', 'codeConductor.workstation', 'codeConductor.policy']);
  });

  it.each(['codeConductor.overview', 'codeConductor.workstation', 'codeConductor.policy'])('explains how to populate %s when no folder is open', (view) => {
    const welcome = manifest.contributes?.viewsWelcome?.find((item) => item.view === view);
    expect(welcome?.when).toBe('workbenchState == empty');
    expect(welcome?.contents).toContain('[Open Folder](command:vscode.openFolder)');
    expect(welcome?.contents).toContain('repository');
  });

  it('writes welcome text VS Code renders as written: links only, no code spans', () => {
    // A welcome view renders [text](command:...) links but shows backticks literally.
    const welcomes = manifest.contributes?.viewsWelcome ?? [];
    expect(welcomes.length).toBeGreaterThan(0);
    for (const welcome of welcomes) expect(welcome.contents, welcome.view).not.toContain('`');
  });
});
