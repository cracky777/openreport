import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  TbArrowLeft, TbBook, TbSearch, TbX, TbChevronRight, TbChevronLeft, TbRocket, TbDatabase, TbSchema,
  TbLayoutDashboard, TbShare, TbClockPlay, TbSettings, TbSparkles, TbListDetails, TbUsers, TbMapPin,
} from 'react-icons/tb';
import RobotHead from '../components/RobotHead';
import api from '../utils/api';
import { useAuth } from '../hooks/useAuth';
import { useIsCompact } from '../hooks/useMediaQuery';
import { guideBlocks } from '../utils/guideBlocks';
import { guideChapters, readingOrder, searchGuide, markWords, guideInline, isMetaLine, bulletLead } from '../utils/guideChapters';
import HelpAssistant, { useHelpStatus } from '../components/Help/HelpAssistant';

// The user guide: the same help.md every assistant answers from, laid out for
// a reader — a contents page by chapter, one topic per page with the next and
// previous ones, and a search that shows where it matched. The Help assistant
// is a panel the reader opens when they want it; the guide reads the same
// without it. Only the guide's own marks are read (bullets, nested bullets,
// numbered steps, **bold**, `code`, shortcuts, "see <topic>") — into React
// elements, never as HTML.

const CHAPTER_ICONS = {
  start: TbRocket, data: TbDatabase, models: TbSchema, reports: TbLayoutDashboard,
  share: TbShare, automate: TbClockPlay, admin: TbSettings, ai: TbSparkles, more: TbListDetails,
};

// Where a first-time reader starts, by role: a viewer is never sent to
// connect a database.
const START_HERE = {
  builder: ['journey', 'datasources', 'file-upload', 'models', 'reports', 'sharing'],
  viewer: ['journey', 'viewer', 'filters', 'export'],
};

const ASSISTANT_KEY = 'openreport.helpAssistantOpen';

function Inline({ text, topics, onOpen }) {
  return guideInline(text, topics).map((p, i) => {
    if (p.kind === 'bold') return <strong key={i}>{p.text}</strong>;
    if (p.kind === 'code') return <code key={i} style={codeStyle}>{p.text}</code>;
    if (p.kind === 'keys') {
      return (
        <span key={i} style={{ whiteSpace: 'nowrap' }}>
          {p.keys.map((k, j) => <span key={j}>{j > 0 && '+'}<kbd style={kbdStyle}>{k}</kbd></span>)}
        </span>
      );
    }
    if (p.kind === 'link') {
      return <a key={i} href={`#${p.id}`} style={inlineLink} onClick={(e) => { e.preventDefault(); onOpen(p.id); }}>{topics.get(p.id) || p.text}</a>;
    }
    return <span key={i}>{p.text}</span>;
  });
}

function Bullet({ text, topics, onOpen }) {
  const { lead, rest } = bulletLead(text);
  return lead
    ? <><strong style={leadStyle}>{lead}</strong>{' — '}<Inline text={rest} topics={topics} onOpen={onOpen} /></>
    : <Inline text={text} topics={topics} onOpen={onOpen} />;
}

/** A topic's body: Who / Where set apart at the top, then the steps and notes. */
function Article({ body, topics, onOpen }) {
  const blocks = guideBlocks(body);
  const meta = [];
  const rest = [];
  for (const b of blocks) {
    if (b.kind !== 'ul') { rest.push(b); continue; }
    const keep = b.items.filter((it) => {
      if (isMetaLine(it.text) && !it.children.length) { meta.push(it.text); return false; }
      return true;
    });
    if (keep.length) rest.push({ ...b, items: keep });
  }
  return (
    <>
      {meta.length > 0 && (
        <div style={metaBox}>
          {meta.map((m, i) => {
            const where = /^Where/.test(m);
            const Icon = where ? TbMapPin : TbUsers;
            return (
              <div key={i} style={metaRow}>
                <Icon size={16} style={{ flexShrink: 0, marginTop: 2, color: 'var(--accent-primary)' }} />
                <div>
                  {m.split(/((?:^|\s)(?:Who|Where)(?: [a-z]{1,12})?:)/).filter(Boolean).map((part, k) => (
                    /^(?:\s)?(?:Who|Where)(?: [a-z]{1,12})?:$/.test(part)
                      ? <strong key={k}>{k > 0 ? ' ' : ''}{part.trim()}</strong>
                      : <Inline key={k} text={part} topics={topics} onOpen={onOpen} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {rest.map((b, i) => {
        if (b.kind === 'p') return <p key={i} style={paraStyle}><Inline text={b.text} topics={topics} onOpen={onOpen} /></p>;
        if (b.kind === 'ol') {
          return (
            <ol key={i} style={stepsStyle}>
              {b.items.map((t, j) => (
                <li key={j} style={stepStyle}>
                  <span style={stepNum} aria-hidden="true">{j + 1}</span>
                  <div style={{ minWidth: 0, paddingTop: 2 }}><Inline text={t} topics={topics} onOpen={onOpen} /></div>
                </li>
              ))}
            </ol>
          );
        }
        return (
          <ul key={i} style={listStyle}>
            {b.items.map((it, j) => (
              <li key={j} style={itemStyle}>
                <Bullet text={it.text} topics={topics} onOpen={onOpen} />
                {it.children.length > 0 && (
                  <ul style={nestedStyle}>{it.children.map((c, k) => <li key={k} style={itemStyle}><Bullet text={c} topics={topics} onOpen={onOpen} /></li>)}</ul>
                )}
              </li>
            ))}
          </ul>
        );
      })}
    </>
  );
}

function Marked({ text, query }) {
  return markWords(text, query).map((p, i) => (p.hit ? <mark key={i} style={markStyle}>{p.text}</mark> : <span key={i}>{p.text}</span>));
}

export default function Help() {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const compact = useIsCompact();
  const { user } = useAuth();
  const builder = user?.role === 'admin' || user?.role === 'editor';
  const [sections, setSections] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const help = useHelpStatus();
  const [askOpen, setAskOpen] = useState(() => {
    try { return !compact && localStorage.getItem(ASSISTANT_KEY) === '1'; } catch { return false; }
  });
  const scrollRef = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    api.get('/help')
      .then((res) => setSections(res.data.sections || []))
      .catch((err) => setError(err.response?.data?.error || 'The guide could not be loaded'));
  }, []);

  const toggleAssistant = (open) => {
    setAskOpen(open);
    if (!compact) { try { localStorage.setItem(ASSISTANT_KEY, open ? '1' : '0'); } catch { /* private mode */ } }
  };

  // The AI chapter is for those who have the assistant, and for the admins
  // who can turn it on.
  const withAi = help.available || user?.role === 'admin';
  const chapters = useMemo(() => guideChapters(sections || [], { ai: withAi }), [sections, withAi]);
  const ordered = useMemo(() => readingOrder(chapters), [chapters]);
  const topics = useMemo(() => new Map(ordered.map((s) => [s.id, s.title])), [ordered]);
  const results = useMemo(() => searchGuide(ordered, query), [ordered, query]);

  // /help#sharing opens that topic; /help, the contents.
  const currentId = decodeURIComponent((hash || '').slice(1));
  const index = ordered.findIndex((s) => s.id === currentId);
  const current = index >= 0 ? ordered[index] : null;
  const searching = query.trim().length > 0;

  const open = (id) => {
    setQuery('');
    navigate(id ? `/help#${id}` : '/help');
  };
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [currentId, searching]);

  // "/" jumps to the search, as on most documentation sites.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const startHere = (START_HERE[builder ? 'builder' : 'viewer']).filter((id) => topics.has(id));

  return (
    <div style={screenStyle}>
      <div ref={scrollRef} style={pageStyle}>
        <header style={headerStyle}>
          <button className="btn-hover" onClick={() => navigate('/')} style={ghostBtn}>
            <TbArrowLeft size={16} /> {compact ? '' : 'Back to the app'}
          </button>
          <button type="button" onClick={() => open(null)} style={titleBtn} title="Contents of the guide">
            <TbBook size={18} color="var(--accent-primary)" /> User guide
          </button>
          <label style={searchStyle}>
            <TbSearch size={15} color="var(--text-muted)" />
            <input ref={searchRef} style={searchInput} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('');
                if (e.key === 'Enter' && results[0]) open(results[0].section.id);
              }}
              placeholder="Search the guide" aria-label="Search the guide" />
            {query ? (
              <button type="button" onClick={() => setQuery('')} style={clearBtn} aria-label="Clear the search"><TbX size={14} /></button>
            ) : (!compact && <kbd style={kbdStyle}>/</kbd>)}
          </label>
          {help.available && (
            <button className="btn-hover" onClick={() => toggleAssistant(!askOpen)} style={askOpen && !compact ? askBtnOn : askBtn}
              aria-pressed={askOpen} title={askOpen ? 'Hide the assistant' : 'Ask the assistant instead of reading'}>
              <RobotHead size={18} /> {!compact && (askOpen ? 'Hide assistant' : 'Ask the assistant')}
            </button>
          )}
        </header>

        <div style={compact ? compactBodyStyle : (current && !searching ? articleLayout : wideLayout)}>
          {!compact && current && !searching && (
            <nav style={navStyle} aria-label="Topics">
              <button type="button" onClick={() => open(null)} style={navHome}><TbChevronLeft size={14} /> All topics</button>
              {chapters.map((c) => (
                <div key={c.id} style={{ marginTop: 14 }}>
                  <div style={navChapter}>{c.title}</div>
                  {c.sections.map((s) => (
                    <a key={s.id} href={`#${s.id}`} onClick={(e) => { e.preventDefault(); open(s.id); }}
                      style={s.id === current.id ? navLinkOn : navLink} aria-current={s.id === current.id ? 'page' : undefined}>
                      {s.title}
                    </a>
                  ))}
                </div>
              ))}
            </nav>
          )}

          <main style={mainStyle}>
            {error && <p style={mutedStyle}>{error}</p>}
            {!sections && !error && <p style={mutedStyle}>Loading the guide…</p>}

            {sections && searching && (
              <div>
                <h1 style={h1Small}>{results.length ? `${results.length} topic${results.length > 1 ? 's' : ''} for “${query.trim()}”` : `Nothing in the guide matches “${query.trim()}”`}</h1>
                {!results.length && (
                  <p style={mutedStyle}>
                    Try another word{help.available ? ', or ' : '.'}
                    {help.available && <button type="button" style={linkBtn} onClick={() => toggleAssistant(true)}>ask the assistant</button>}
                  </p>
                )}
                <div style={resultsStyle}>
                  {results.map(({ section, chapter, snippet }) => (
                    <a key={section.id} href={`#${section.id}`} className="btn-hover" style={resultCard}
                      onClick={(e) => { e.preventDefault(); open(section.id); }}>
                      <div style={eyebrow}>{chapter.title}</div>
                      <div style={resultTitle}><Marked text={section.title} query={query} /></div>
                      <div style={resultSnippet}><Marked text={snippet} query={query} /></div>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {sections && !searching && current && (
              <article style={articleStyle}>
                {compact && <button type="button" onClick={() => open(null)} style={navHome}><TbChevronLeft size={14} /> All topics</button>}
                <div style={crumbs}>
                  <button type="button" style={crumbBtn} onClick={() => open(null)}>User guide</button>
                  <TbChevronRight size={12} />
                  <span>{current.chapter.title}</span>
                </div>
                <h1 style={h1}>{current.title}</h1>
                <Article body={current.body} topics={topics} onOpen={open} />
                <div style={pagerStyle}>
                  {index > 0 ? (
                    <a href={`#${ordered[index - 1].id}`} className="btn-hover" style={pagerCard} onClick={(e) => { e.preventDefault(); open(ordered[index - 1].id); }}>
                      <span style={pagerLabel}><TbChevronLeft size={13} /> Previous</span>
                      <span style={pagerTitle}>{ordered[index - 1].title}</span>
                    </a>
                  ) : <span />}
                  {index < ordered.length - 1 && (
                    <a href={`#${ordered[index + 1].id}`} className="btn-hover" style={{ ...pagerCard, textAlign: 'right', alignItems: 'flex-end' }} onClick={(e) => { e.preventDefault(); open(ordered[index + 1].id); }}>
                      <span style={pagerLabel}>Next <TbChevronRight size={13} /></span>
                      <span style={pagerTitle}>{ordered[index + 1].title}</span>
                    </a>
                  )}
                </div>
              </article>
            )}

            {sections && !searching && !current && (
              <>
                <section style={heroStyle}>
                  <h1 style={heroTitle}>How can we help?</h1>
                  <p style={heroText}>Everything OpenReport does, step by step: from connecting your data to sharing a finished report.</p>
                  {startHere.length > 0 && (
                    <div style={startRow}>
                      <span style={startLabel}>Start here</span>
                      {startHere.map((id) => (
                        <button key={id} type="button" className="btn-hover" style={chip} onClick={() => open(id)}>{topics.get(id)}</button>
                      ))}
                    </div>
                  )}
                  {help.available && !askOpen && (
                    <button type="button" className="btn-hover" style={askCard} onClick={() => toggleAssistant(true)}>
                      <RobotHead size={26} />
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' }}>
                        <strong style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>Prefer to ask?</strong>
                        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>The assistant answers from this same guide.</span>
                      </span>
                    </button>
                  )}
                </section>

                <div style={compact ? chapterListCompact : chapterGrid}>
                  {chapters.map((c) => {
                    const Icon = CHAPTER_ICONS[c.id] || TbListDetails;
                    return (
                      <section key={c.id} style={chapterCard}>
                        <div style={chapterHead}>
                          <span style={chapterIcon}><Icon size={18} /></span>
                          <div style={{ minWidth: 0 }}>
                            <h2 style={chapterTitle}>{c.title}</h2>
                            {c.blurb && <p style={chapterBlurb}>{c.blurb}</p>}
                          </div>
                        </div>
                        <ul style={chapterTopics}>
                          {c.sections.map((s) => (
                            <li key={s.id}>
                              <a href={`#${s.id}`} className="btn-hover" style={topicLink} onClick={(e) => { e.preventDefault(); open(s.id); }}>
                                <span>{s.title}</span>
                                <TbChevronRight size={14} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                              </a>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </>
            )}
          </main>
        </div>
      </div>
      {help.available && (
        <HelpAssistant compact={compact} open={askOpen} onClose={() => toggleAssistant(false)} status={help.status} onStatusChange={help.refresh} />
      )}
    </div>
  );
}

const screenStyle = { display: 'flex', height: 'var(--app-h)', backgroundColor: 'var(--bg-app)' };
// The guide scrolls on its own, beside the assistant.
const pageStyle = { flex: 1, minWidth: 0, height: 'var(--app-h)', overflowY: 'auto', backgroundColor: 'var(--bg-app)' };
const headerStyle = {
  position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px',
  background: 'var(--bg-panel)', borderBottom: '1px solid var(--border-default)',
};
const ghostBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', fontSize: 13, borderRadius: 8, cursor: 'pointer',
  background: 'transparent', border: '1px solid var(--border-default)', color: 'var(--text-secondary)', flexShrink: 0,
};
const titleBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 6px', fontSize: 15, fontWeight: 650, cursor: 'pointer',
  border: 'none', background: 'transparent', color: 'var(--text-primary)', flexShrink: 0, whiteSpace: 'nowrap',
};
const searchStyle = {
  display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', padding: '7px 10px', width: 'min(340px, 100%)', minWidth: 0, boxSizing: 'border-box',
  border: '1px solid var(--border-default)', borderRadius: 10, background: 'var(--bg-app)',
};
const searchInput = { flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 13.5, color: 'var(--text-primary)' };
const clearBtn = { display: 'inline-flex', padding: 2, border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' };
const askBtn = { ...ghostBtn, color: 'var(--text-primary)' };
const askBtnOn = { ...ghostBtn, color: 'var(--accent-primary-text)', background: 'var(--accent-primary-soft)', borderColor: 'var(--accent-primary-border)' };

const wideLayout = { maxWidth: 1080, margin: '0 auto', padding: '32px 24px 64px' };
const articleLayout = { display: 'grid', gridTemplateColumns: '250px minmax(0, 1fr)', gap: 40, maxWidth: 1080, margin: '0 auto', padding: '32px 24px 64px' };
const compactBodyStyle = { padding: '20px 16px 48px' };
const mainStyle = { minWidth: 0 };

const navStyle = { position: 'sticky', top: 84, alignSelf: 'start', display: 'flex', flexDirection: 'column', maxHeight: 'calc(var(--app-h) - 110px)', overflowY: 'auto', paddingRight: 6 };
const navHome = {
  display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start', padding: '4px 6px', marginBottom: 4, fontSize: 13, fontWeight: 600,
  border: 'none', background: 'transparent', color: 'var(--accent-primary-text)', cursor: 'pointer',
};
const navChapter = { padding: '0 8px 4px', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)' };
const navLink = { display: 'block', padding: '5px 8px', fontSize: 13, lineHeight: 1.35, borderRadius: 6, color: 'var(--text-secondary)', textDecoration: 'none', borderLeft: '2px solid transparent' };
const navLinkOn = { ...navLink, color: 'var(--accent-primary-text)', background: 'var(--accent-primary-soft)', borderLeftColor: 'var(--accent-primary)', fontWeight: 600 };

const articleStyle = { maxWidth: 720 };
const crumbs = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 };
const crumbBtn = { padding: 0, border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12.5, textDecoration: 'underline', textUnderlineOffset: 2 };
const h1 = { margin: '0 0 20px', fontSize: 28, lineHeight: 1.2, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-primary)' };
const h1Small = { margin: '0 0 16px', fontSize: 20, fontWeight: 650, color: 'var(--text-primary)' };
const bodyText = { fontSize: 15, lineHeight: 1.7, color: 'var(--text-primary)' };
const paraStyle = { margin: '0 0 14px', ...bodyText };
const listStyle = { margin: '0 0 18px', paddingLeft: 22, ...bodyText };
const nestedStyle = { margin: '6px 0 2px', paddingLeft: 20 };
const itemStyle = { margin: '0 0 10px' };
const leadStyle = { fontWeight: 650 };
const stepsStyle = { listStyle: 'none', margin: '0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 10, ...bodyText };
const stepStyle = { display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 14px', borderRadius: 10, background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)' };
const stepNum = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, flexShrink: 0, borderRadius: '50%',
  fontSize: 13, fontWeight: 700, background: 'var(--accent-primary)', color: '#fff',
};
const metaBox = {
  display: 'flex', flexDirection: 'column', gap: 8, margin: '0 0 22px', padding: '12px 16px', borderRadius: 10,
  background: 'var(--accent-primary-soft)', border: '1px solid var(--accent-primary-border)', fontSize: 14, lineHeight: 1.55, color: 'var(--text-primary)',
};
const metaRow = { display: 'flex', gap: 10, alignItems: 'flex-start' };
const codeStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '0.88em', padding: '1px 5px', borderRadius: 4, background: 'var(--bg-subtle)' };
const kbdStyle = {
  display: 'inline-block', minWidth: 18, padding: '0 5px', fontFamily: 'inherit', fontSize: 11.5, lineHeight: '18px', textAlign: 'center',
  borderRadius: 4, border: '1px solid var(--border-strong)', borderBottomWidth: 2, background: 'var(--bg-panel)', color: 'var(--text-secondary)',
};
const inlineLink = { color: 'var(--accent-primary-text)', fontWeight: 550, textDecoration: 'underline', textUnderlineOffset: 2 };
const linkBtn = { padding: 0, border: 'none', background: 'transparent', color: 'var(--accent-primary-text)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline' };

const pagerStyle = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 36, paddingTop: 20, borderTop: '1px solid var(--border-default)' };
const pagerCard = {
  display: 'flex', flexDirection: 'column', gap: 4, padding: '12px 14px', borderRadius: 10, textDecoration: 'none',
  border: '1px solid var(--border-default)', background: 'var(--bg-panel)',
};
const pagerLabel = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--text-muted)' };
const pagerTitle = { fontSize: 14, fontWeight: 600, color: 'var(--accent-primary-text)' };

const heroStyle = { margin: '8px 0 32px' };
const heroTitle = { margin: '0 0 8px', fontSize: 32, fontWeight: 750, letterSpacing: '-0.025em', color: 'var(--text-primary)' };
const heroText = { margin: '0 0 18px', fontSize: 15.5, lineHeight: 1.6, color: 'var(--text-secondary)', maxWidth: 620 };
const startRow = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 18 };
const startLabel = { fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)', marginRight: 4 };
const chip = {
  padding: '6px 12px', fontSize: 13, borderRadius: 999, cursor: 'pointer',
  border: '1px solid var(--border-default)', background: 'var(--bg-panel)', color: 'var(--text-primary)',
};
const askCard = {
  display: 'inline-flex', alignItems: 'center', gap: 12, padding: '10px 16px 10px 12px', borderRadius: 12, cursor: 'pointer',
  border: '1px dashed var(--accent-primary-border)', background: 'var(--bg-panel)',
};
const chapterGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 };
const chapterListCompact = { display: 'flex', flexDirection: 'column', gap: 14 };
const chapterCard = {
  display: 'flex', flexDirection: 'column', gap: 10, padding: 18, borderRadius: 12,
  border: '1px solid var(--border-default)', background: 'var(--bg-panel)', boxShadow: 'var(--shadow-sm)',
};
const chapterHead = { display: 'flex', gap: 12, alignItems: 'flex-start' };
const chapterIcon = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, flexShrink: 0, borderRadius: 9,
  background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)',
};
const chapterTitle = { margin: '0 0 2px', fontSize: 15.5, fontWeight: 650, color: 'var(--text-primary)' };
const chapterBlurb = { margin: 0, fontSize: 13, lineHeight: 1.45, color: 'var(--text-secondary)' };
const chapterTopics = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' };
const topicLink = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 8px', margin: '0 -8px',
  borderRadius: 6, fontSize: 13.5, color: 'var(--text-primary)', textDecoration: 'none',
};

const resultsStyle = { display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760 };
const resultCard = {
  display: 'flex', flexDirection: 'column', gap: 4, padding: '12px 16px', borderRadius: 10, textDecoration: 'none',
  border: '1px solid var(--border-default)', background: 'var(--bg-panel)',
};
const eyebrow = { fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)' };
const resultTitle = { fontSize: 15, fontWeight: 650, color: 'var(--text-primary)' };
const resultSnippet = { fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-secondary)' };
const markStyle = { background: 'var(--state-warning-soft)', color: 'inherit', borderRadius: 3, padding: '0 1px' };
const mutedStyle = { fontSize: 14, color: 'var(--text-muted)' };
