/**
 * The one switch for LoreCraft's own AI features, in Settings › AI. When it is off, nothing
 * that uses a model is offered, nothing runs in the background, and the AI client refuses to
 * send. Outside tools through MCP are not affected: they have their own switch.
 */

import { t } from '../lib/i18n';
import { useSettings } from './settings';

/** Whether AI features are on right now. Settings from before the switch count as on. */
export function aiOn(): boolean {
  return useSettings.getState().settings.ai.enabled !== false;
}

/** The same, for a component, which renders again when the switch changes. */
export function useAiOn(): boolean {
  return useSettings((s) => s.settings.ai.enabled !== false);
}

/** Calls the listener whenever the switch changes. Returns a function that stops listening. */
export function onAiSwitch(listener: (on: boolean) => void): () => void {
  return useSettings.subscribe((state, previous) => {
    const on = state.settings.ai.enabled !== false;
    if (on !== (previous.settings.ai.enabled !== false)) listener(on);
  });
}

/** Said when something asks for AI while it is off. */
export function aiOffMessage(): string {
  return t('AI features are turned off. You can turn them on in Settings › AI.');
}
