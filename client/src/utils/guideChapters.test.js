import { describe, expect, test } from 'vitest';
import { guideChapters, readingOrder, searchGuide, markWords, guideInline, isMetaLine, bulletLead } from './guideChapters';

const S = (id, title, body = '') => ({ id, title, body });

describe('the user guide arranged for a reader', () => {
  test('sections go to their chapter, an unknown one to More topics, the AI chapter only when asked', () => {
    const sections = [S('roles', 'Roles'), S('journey', 'Getting around'), S('ask', 'Help'), S('newthing', 'New')];
    expect(guideChapters(sections).map((c) => [c.id, c.sections.map((s) => s.id)]))
      .toEqual([['start', ['journey', 'roles']], ['ai', ['ask']], ['more', ['newthing']]]);
    expect(guideChapters(sections, { ai: false }).map((c) => c.id)).toEqual(['start', 'more']);
  });

  test('search needs every word, puts title matches first and quotes around the match', () => {
    const ordered = readingOrder(guideChapters([
      S('filters', 'Filters', '- Report filters apply to every visual of the report.'),
      S('export', 'Exporting a report', '- Export PDF, Export Excel.'),
    ]));
    expect(searchGuide(ordered, 'report').map((h) => h.section.id)).toEqual(['export', 'filters']);
    expect(searchGuide(ordered, 'report pdf').map((h) => h.section.id)).toEqual(['export']);
    expect(searchGuide(ordered, 'visual')[0].snippet).toContain('every visual');
    expect(searchGuide(ordered, '  ')).toEqual([]);
  });

  test('matches are marked whatever their case', () => {
    expect(markWords('Export PDF and pdf', 'pdf')).toEqual([
      { text: 'Export ', hit: false }, { text: 'PDF', hit: true }, { text: ' and ', hit: false }, { text: 'pdf', hit: true },
    ]);
  });

  test('inline marks: bold, code, shortcuts, and "see" a known topic', () => {
    const topics = new Map([['workspaces', 'Workspaces']]);
    expect(guideInline('Press Alt+← or **Save** (see workspaces, see nothing)', topics)).toEqual([
      { kind: 'text', text: 'Press ' }, { kind: 'keys', text: 'Alt+←', keys: ['Alt', '←'] }, { kind: 'text', text: ' or ' },
      { kind: 'bold', text: 'Save' }, { kind: 'text', text: ' (' }, { kind: 'text', text: 'see ' }, { kind: 'link', text: 'workspaces', id: 'workspaces' },
      { kind: 'text', text: ', ' }, { kind: 'text', text: 'see nothing' }, { kind: 'text', text: ')' },
    ]);
  });

  test('Who / Where lines and short leads', () => {
    expect(isMetaLine('Who: admins and editors.')).toBe(true);
    expect(isMetaLine('Who can build: the owner.')).toBe(true);
    expect(isMetaLine('Text: Shapes → Text')).toBe(false);
    expect(bulletLead('Text: Shapes → Text')).toEqual({ lead: 'Text', rest: 'Shapes → Text' });
    expect(bulletLead('Click it. Then: done')).toEqual({ lead: null, rest: 'Click it. Then: done' });
  });
});
