import { describe, it, expect } from 'vitest';
import { mergeFields, mergeModelSave } from './mergeModelEdits';

const dim = (name, extra = {}) => ({ name, table: 't', column: name, type: 'string', ...extra });

// Saving the model editor erased what was saved meanwhile from elsewhere (the
// AI studio, Let's Talk, another tab). It now writes only what the author
// changed on screen onto the saved model.
describe('mergeFields', () => {
  it('keeps a measure added elsewhere while the editor was open', () => {
    const base = [dim('a')];
    const mine = [dim('a', { label: 'A' })];
    const theirs = [dim('a'), dim('_calc.ratio')];
    expect(mergeFields(base, mine, theirs).map((f) => f.name)).toEqual(['a', '_calc.ratio']);
  });

  it('keeps synonyms remembered elsewhere beside the label changed here', () => {
    const base = [dim('a')];
    const mine = [dim('a', { label: 'Amount' })];
    const theirs = [dim('a', { synonyms: ['revenue'] })];
    expect(mergeFields(base, mine, theirs)).toEqual([dim('a', { label: 'Amount', synonyms: ['revenue'] })]);
  });

  it('the author wins on the same attribute, and removes what they removed', () => {
    const base = [dim('a', { label: 'x' }), dim('b')];
    const mine = [dim('a', { label: 'mine' })];
    const theirs = [dim('a', { label: 'theirs' }), dim('b', { label: 'B' })];
    expect(mergeFields(base, mine, theirs)).toEqual([dim('a', { label: 'mine' })]);
  });

  it('an attribute removed on screen is removed', () => {
    const base = [dim('a', { description: 'old' })];
    const mine = [dim('a')];
    const theirs = [dim('a', { description: 'old', synonyms: ['s'] })];
    expect(mergeFields(base, mine, theirs)).toEqual([dim('a', { synonyms: ['s'] })]);
  });

  it('a field removed elsewhere stays removed unless edited here', () => {
    const base = [dim('a'), dim('b')];
    expect(mergeFields(base, [dim('a'), dim('b')], [dim('a')]).map((f) => f.name)).toEqual(['a']);
    expect(mergeFields(base, [dim('a'), dim('b', { label: 'kept' })], [dim('a')]).map((f) => f.name)).toEqual(['a', 'b']);
  });
});

describe('mergeModelSave', () => {
  it('other settings: the author\'s change, else the saved value', () => {
    const base = { description: 'd', joins: [], dimensions: [], measures: [] };
    const mine = { description: 'mine', joins: [], dimensions: [], measures: [] };
    const theirs = { description: 'd', joins: [{ from: 'a', to: 'b' }], dimensions: [], measures: [dim('m')] };
    expect(mergeModelSave(base, mine, theirs)).toEqual({
      description: 'mine', joins: [{ from: 'a', to: 'b' }], dimensions: [], measures: [dim('m')],
    });
  });
});
