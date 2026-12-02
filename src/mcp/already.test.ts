/** A suggestion whose change is already there, as when two tools suggested the same thing. */
import { describe, expect, it } from 'vitest';

import type { PmNode } from '../lib/types';
import { canUndo } from './actions';
import type { AnyProposal, TextProposal } from './api';
import { alreadyWritten, applyTextProposal } from './apply';

const para = (text: string): PmNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...texts: string[]): PmNode => ({ type: 'doc', content: texts.map(para) });

const edit = (quote: string, replacement: string) =>
  ({ id: 'e1', client: 'c', kind: 'edit', targetKind: 'node', targetId: 'n1', title: 'Scene', status: 'pending', createdAt: '', payload: { quote, replacement } }) as unknown as TextProposal;

describe('a text change made already', () => {
  const after = 'The tide came in slowly over the black stones of the bay.';

  it('is recognized once the first copy has been applied', () => {
    const p = edit('The tide came in.', after);
    const first = applyTextProposal(doc('The tide came in.'), p);
    expect('doc' in first).toBe(true);
    const now = 'doc' in first ? (first.doc as unknown as PmNode) : doc();
    // The second copy cannot find its quote, but its words are all there.
    expect('stale' in applyTextProposal(now, p)).toBe(true);
    expect(alreadyWritten(now, p)).toBe(true);
  });

  it('is not claimed for a short change, or for words that are not there', () => {
    expect(alreadyWritten(doc('She left.'), edit('He left.', 'She left.'))).toBe(false);
    expect(alreadyWritten(doc('Something else entirely happened here.'), edit('The tide came in.', after))).toBe(false);
  });

  it('ignores emphasis a model added that the text does not have', () => {
    expect(alreadyWritten(doc(after), edit('x', `The tide came in *slowly* over the black stones of the bay.`))).toBe(true);
  });
});

describe('Undo on a change that was already there', () => {
  const applied = (undo: unknown): AnyProposal =>
    ({ id: 'a1', client: 'c', kind: 'pageRename', targetKind: 'page', targetId: 'p1', title: 'Aria', status: 'applied', createdAt: '', payload: { undo } }) as unknown as AnyProposal;

  it('is not offered, since undoing it would take back the first copy', () => {
    expect(canUndo(applied({ documentsChanged: 1 }))).toBe(true);
    expect(canUndo(applied({ already: true, report: 'It was already done, so nothing changed.' }))).toBe(false);
  });
});
