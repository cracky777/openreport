import { describe, expect, test } from 'vitest';
import { storedMessages, splitParts, openingChoice } from './useConversationHistory';

describe('an assistant conversation as kept on the server', () => {
  test('both engines of a panel in one list, in time order, without what was read from the data', () => {
    const main = { messages: [{ role: 'user', text: 'a', at: 1 }, { role: 'assistant', text: 'b', at: 4, reads: [{ rows: [1] }], images: ['x'] }] };
    const model = { messages: [{ role: 'user', text: 'c', at: 2 }] };
    const kept = storedMessages([['main', main], ['model', model]]);
    expect(kept).toEqual([
      { role: 'user', text: 'a', at: 1, part: 'main' },
      { role: 'user', text: 'c', at: 2, part: 'model' },
      { role: 'assistant', text: 'b', at: 4, part: 'main' },
    ]);
    expect(splitParts(kept, 'model')).toEqual([{ role: 'user', text: 'c', at: 2 }]);
    expect(splitParts([{ role: 'user', text: 'old' }], 'main')).toEqual([{ role: 'user', text: 'old' }]);
  });

  test('opening: load what was left open, keep the same thread, or never overwrite a question just asked', () => {
    const kept = [{ role: 'user', text: 'x', at: 1 }];
    expect(openingChoice([], kept, false)).toBe('load');
    expect(openingChoice([], [], false)).toBe('new');
    expect(openingChoice([{ role: 'user', text: 'x', at: 1 }], kept, false)).toBe('adopt');
    expect(openingChoice([{ role: 'user', text: 'handed over', at: 9 }], kept, false)).toBe('new');
    expect(openingChoice([], kept, true)).toBe('new');
  });
});
