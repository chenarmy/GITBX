import { afterEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const logInfoMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@/api/common', () => ({
  isTauri: () => true,
  parseGitResponse: vi.fn(),
  getConsole: () => ({
    logInfo: (...args: unknown[]) => logInfoMock(...args),
    logCommand: vi.fn(),
    logSuccess: vi.fn(),
  }),
  gitbxFetch: vi.fn(),
}));

import { getEditorDisplayName, openInEditor } from '@/api/domain/systemApi';

describe('systemApi editor support', () => {
  afterEach(() => {
    invokeMock.mockReset();
    logInfoMock.mockReset();
  });

  it('maps supported editors to display names including OpenIDEA and Winc', () => {
    expect(getEditorDisplayName('vscode')).toBe('Visual Studio Code');
    expect(getEditorDisplayName('idea')).toBe('IntelliJ IDEA');
    expect(getEditorDisplayName('openidea')).toBe('OpenIDEA');
    expect(getEditorDisplayName('winc')).toBe('Winc');
  });

  it('invokes open_in_editor with openidea and logs the display name', async () => {
    invokeMock.mockResolvedValueOnce(undefined);

    await openInEditor('D:/GITBX', 'openidea');

    expect(invokeMock).toHaveBeenCalledWith('open_in_editor', {
      repoPath: 'D:/GITBX',
      editor: 'openidea',
    });
    expect(logInfoMock).toHaveBeenCalledWith('Opened D:/GITBX in OpenIDEA.');
  });

  it('invokes open_in_editor with winc and logs the display name', async () => {
    invokeMock.mockResolvedValueOnce(undefined);

    await openInEditor('D:/GITBX', 'winc');

    expect(invokeMock).toHaveBeenCalledWith('open_in_editor', {
      repoPath: 'D:/GITBX',
      editor: 'winc',
    });
    expect(logInfoMock).toHaveBeenCalledWith('Opened D:/GITBX in Winc.');
  });
});
