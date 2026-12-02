import { describe, expect, it } from 'vitest';

import { shownToasts, toast } from './toasts';

describe('toasts', () => {
  it('shows the same news once, however often it comes, but keeps one error per problem', () => {
    toast('A suggestion arrived.');
    toast('A suggestion arrived.');
    toast('Saved.', 'success');
    toast('A suggestion arrived.');
    expect(shownToasts().filter((t) => t.text === 'A suggestion arrived.')).toHaveLength(1);
    expect(shownToasts().at(-1)?.text).toBe('A suggestion arrived.');

    const dismissText = toast('The disk is busy.', 'error');
    toast('The disk is busy.', 'error');
    expect(shownToasts().filter((t) => t.kind === 'error')).toHaveLength(2);
    dismissText();
    expect(shownToasts().filter((t) => t.kind === 'error')).toHaveLength(1);
  });
});
