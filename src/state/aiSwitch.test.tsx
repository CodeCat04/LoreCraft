/**
 * The switch for LoreCraft's own AI features: commands, the menu bar, and the AI client all
 * follow it, and outside tools' commands stay.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoked = vi.hoisted(() => [] as string[]);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string) => {
    invoked.push(command);
    return new Promise(() => {});
  },
  Channel: class {
    onmessage: unknown = null;
  },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

import { DEFAULT_SETTINGS } from '../lib/settings';
import { AiError, stream } from '../ai/client';
import { commandForShortcut, getCommand, isAiCommand, isEnabled, registerCommands } from '../shell/commands';
import { MenuBar } from '../shell/MenuBar';
import { aiOn, onAiSwitch } from './aiSwitch';
import { useSettings } from './settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

registerCommands([
  { id: 'switch.save', title: 'Save', menu: 'File', run: () => {} },
  { id: 'switch.ask', title: 'Ask AI', menu: 'AI', shortcut: 'Ctrl+Shift+K', run: () => {} },
  { id: 'switch.outside', title: 'Outside suggestions', menu: 'AI', ai: false, run: () => {} },
  { id: 'switch.meaning', title: 'Search by meaning', menu: 'Edit', ai: true, run: () => {} },
]);

function setAi(enabled: boolean) {
  act(() => {
    useSettings.setState((s) => ({ settings: { ...s.settings, ai: { ...s.settings.ai, enabled } } }));
  });
}

beforeEach(() => {
  invoked.length = 0;
  setAi(true);
});

describe('the AI switch', () => {
  it('is on by default, and for settings saved before it existed', () => {
    expect(DEFAULT_SETTINGS.ai.enabled).toBe(true);
    expect(aiOn()).toBe(true);
    act(() => {
      useSettings.setState((s) => {
        const { enabled: _gone, ...older } = s.settings.ai;
        return { settings: { ...s.settings, ai: older as typeof s.settings.ai } };
      });
    });
    expect(aiOn()).toBe(true);
  });

  it('turns off commands in the AI menu and any marked as AI, but keeps the ones marked not', () => {
    const ask = getCommand('switch.ask')!;
    const outside = getCommand('switch.outside')!;
    const meaning = getCommand('switch.meaning')!;
    expect([isAiCommand(ask), isAiCommand(outside), isAiCommand(meaning)]).toEqual([true, false, true]);
    expect(isEnabled(ask)).toBe(true);
    expect(commandForShortcut('Ctrl+Shift+K')?.id).toBe('switch.ask');

    setAi(false);
    expect(isEnabled(ask)).toBe(false);
    expect(isEnabled(meaning)).toBe(false);
    expect(isEnabled(outside)).toBe(true);
    expect(isEnabled(getCommand('switch.save')!)).toBe(true);
    expect(commandForShortcut('Ctrl+Shift+K')).toBeUndefined();
  });

  it('tells listeners only when it changes', () => {
    const heard: boolean[] = [];
    const stop = onAiSwitch((on) => heard.push(on));
    setAi(false);
    setAi(false);
    setAi(true);
    stop();
    setAi(false);
    expect(heard).toEqual([false, true]);
  });

  it('stops the AI client before anything is sent', async () => {
    setAi(false);
    const handle = stream({ task: 'chat', prompt: 'Hello' });
    const error = await handle.done.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).code).toBe('AI_OFF');
    expect(invoked).not.toContain('ai_stream');
  });
});

describe('the menu bar with AI off', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<MenuBar />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const titles = () => [...host.querySelectorAll('[role="menubar"] > * button, [role="menubar"] > button')].map((b) => b.textContent);

  it('has no AI menu while AI features are off, and gets it back when they are on', () => {
    expect(titles()).toContain('AI');
    setAi(false);
    expect(titles()).not.toContain('AI');
    expect(titles()).toContain('File');
    setAi(true);
    expect(titles()).toContain('AI');
  });
});
