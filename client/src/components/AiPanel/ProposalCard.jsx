import { useState, useMemo, useRef, useEffect } from 'react';
import { TbCheck, TbPlus, TbPalette, TbArrowsMove, TbStack2, TbBrush, TbArrowBackUp, TbPuzzle, TbBulb, TbEye, TbMathFunction, TbCategory } from 'react-icons/tb';
import { WIDGET_TYPES, CustomVisualWidget } from '../Widgets';
import { samplePreviewData, describeShaping, describeUnderstood, MAX_LISTED_MOVES, designChoice, keepChoices } from '../../utils/aiProposal';
import WidgetPreview from './WidgetPreview';
import { useWidgetPreview } from '../../hooks/useWidgetPreview';

const cardStyle = {
  border: '1px solid var(--border-default)', borderRadius: 8, background: 'var(--bg-panel)',
  padding: 10, display: 'flex', flexDirection: 'column', gap: 8,
};
const widgetBlockStyle = { display: 'flex', flexDirection: 'column', gap: 6 };
const rowStyle = { display: 'flex', gap: 8, alignItems: 'flex-start' };
const iconStyle = { flexShrink: 0, marginTop: 2, color: 'var(--accent-primary)' };
const titleStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', wordBreak: 'break-word' };
const metaStyle = { fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-word' };
const rationaleStyle = { fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: 2 };
// What the assistant cannot do for the author (remove a visual, split a page):
// set apart from the changes, since applying the card does none of it.
const adviceStyle = {
  display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', fontSize: 11, lineHeight: 1.4,
  color: 'var(--text-secondary)', background: 'var(--bg-subtle)', borderLeft: '2px solid var(--accent-primary)', borderRadius: 4,
};
const adviceTitleStyle = { display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600, color: 'var(--text-primary)' };
const actionsStyle = { display: 'flex', gap: 6, justifyContent: 'flex-end' };
const applyBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 10px', fontSize: 12, fontWeight: 600,
  border: 'none', borderRadius: 6, background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer',
};
const quietBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 10px', fontSize: 12,
  border: '1px solid var(--border-default)', borderRadius: 6,
  background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer',
};
const doneStyle = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, color: 'var(--text-muted)' };
// Each line of a card with several can be unticked: it is then left out.
const choiceStyle = { flexShrink: 0, margin: '2px 0 0', accentColor: 'var(--accent-primary)', cursor: 'pointer' };
const droppedStyle = { opacity: 0.45 };
const swatchStyle = (c) => ({
  display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: c,
  border: '1px solid var(--border-default)', marginRight: 3, verticalAlign: 'middle',
});

function fieldLabels(binding, model) {
  const label = (name) => {
    const f = model?.dimensions?.find((d) => d.name === name) || model?.measures?.find((m) => m.name === name);
    return f?.label || name;
  };
  const b = binding || {};
  const sm = b.scatterMeasures || {};
  const names = [
    ...(b.selectedDimensions || []), ...(b.groupBy || []), ...(b.columnDimensions || []),
    ...(b.selectedMeasures || []), sm.x, sm.y, sm.size,
  ].filter(Boolean);
  return [...new Set(names)].map(label).join(' · ');
}

const HEX_COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const OP_ICONS = { update_config: TbPalette, move: TbArrowsMove, z_order: TbStack2, report_settings: TbBrush, page_nav: TbBrush };

function describeValue(key, v) {
  if (typeof v === 'string' && v.startsWith('#')) return <><span style={swatchStyle(v)} />{v}</>;
  if (key === 'palette' && Array.isArray(v)) return <>{v.map((c, i) => <span key={i} style={swatchStyle(c)} />)}</>;
  if (key === 'legendColors' && v && !Object.keys(v).length) return 'reset to the palette';
  if (key === 'tableConfig' && v && typeof v === 'object') {
    // Only colors get a swatch: a font name or a size drew an empty square.
    const colors = Object.values(v).flatMap((group) => Object.values(group)).filter((c) => typeof c === 'string' && HEX_COLOR.test(c));
    return <>{Object.keys(v).join(', ')} {colors.slice(0, 8).map((c, i) => <span key={i} style={swatchStyle(c)} />)}</>;
  }
  if ((key === 'legendColors' || key === 'legendSymbols') && v && typeof v === 'object') return `${Object.keys(v).length} series`;
  // A gradient, a shadow, a N-1 style: what it says, in a few words.
  if (v && typeof v === 'object') {
    return <>{Object.entries(v).map(([k, x], i) => (
      <span key={k}>{i ? ' · ' : ''}{k === 'enabled' ? (x ? 'on' : 'off') : typeof x === 'string' && HEX_COLOR.test(x) ? <span style={swatchStyle(x)} /> : `${k} ${x}`}</span>
    ))}</>;
  }
  if (v === null) return 'default';
  return String(v);
}

// The checkbox of a line, shown only while the card is open and has more than
// one line to choose from.
function Choice({ choice }) {
  if (!choice) return null;
  return (
    <input type="checkbox" style={choiceStyle} checked={choice.kept} onChange={choice.toggle}
      aria-label={choice.kept ? 'Leave this change out' : 'Keep this change'} title={choice.kept ? 'Untick to leave this out' : 'Tick to apply this too'} />
  );
}

function DesignOp({ op, titleOf, choice }) {
  const Icon = OP_ICONS[op.op] || TbPalette;
  let what;
  if (op.op === 'move') what = `Move to ${op.x}, ${op.y} — ${op.w} × ${op.h}`;
  else if (op.op === 'z_order') what = op.to === 'front' ? 'Bring to front' : 'Send to back';
  else {
    // A page_nav op also names the icons it gives the pages, and its logo.
    const icons = Object.values(op.icons || {});
    const entries = [
      ...Object.entries(op.set || {}),
      ...(icons.length ? [['icons', icons.map((n) => n || 'none').join(', ')]] : []),
      ...(op.logo !== undefined ? [['logo', op.logo ? 'the image you added' : 'none']] : []),
    ];
    what = entries.map(([k, v], i) => (
      <span key={k}>{i > 0 ? ' · ' : ''}{k}: {k === 'icons' || k === 'logo' ? v : describeValue(k, v)}</span>
    ));
  }
  return (
    <div style={{ ...rowStyle, ...(choice && !choice.kept ? droppedStyle : null) }}>
      <Choice choice={choice} />
      <Icon size={15} style={iconStyle} />
      <div style={{ minWidth: 0 }}>
        <div style={titleStyle}>{op.op === 'report_settings' ? 'Report' : op.op === 'page_nav' ? 'Page menu' : `${titleOf(op.widgetId, op)}${op.page ? ` · ${op.page}` : ''}`}</div>
        <div style={metaStyle}>{what}</div>
      </div>
    </div>
  );
}

const PREVIEW_HEIGHT = 240;
const loadingStyle = { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#6b7280' };
const previewStyle = { height: PREVIEW_HEIGHT, border: '1px solid var(--border-default)', borderRadius: 6, background: '#fff', overflow: 'hidden' };
const codeStyle = {
  maxHeight: 220, overflow: 'auto', margin: 0, padding: 8, fontSize: 10.5, lineHeight: 1.45,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', whiteSpace: 'pre',
  color: 'var(--text-secondary)', background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', borderRadius: 6,
};
const linkBtn = { background: 'none', border: 'none', padding: 0, fontSize: 11, color: 'var(--accent-primary)', cursor: 'pointer', textAlign: 'left' };

function configDefaults(manifest) {
  const out = {};
  for (const c of manifest?.configSchema || []) if (c.default !== undefined) out[c.key] = c.default;
  return out;
}

// Code the assistant wrote, shown to the one person who may install it: what
// it looks like and what it says, so adding it is a decision. It draws the
// rows the author's own session reads for its fields, in the no-network
// sandbox it will run in once added: on made-up rows (« Antenne A ») a visual
// that places cities by their name found none and showed an empty frame.
// Made-up rows only when the query fails.
export function VisualPreview({ proposal, model, reportId, settings }) {
  const [showCode, setShowCode] = useState(false);
  const widget = useMemo(() => ({ type: 'customVisual', config: {}, dataBinding: proposal.dataBinding }), [proposal.dataBinding]);
  const fetched = useWidgetPreview(widget, { model, reportId, settings });
  const sample = useMemo(() => samplePreviewData(proposal.dataBinding, model), [proposal.dataBinding, model]);
  const real = fetched.data?.rows?.length ? fetched.data : null;
  const data = real || sample;
  const config = useMemo(() => configDefaults(proposal.manifest), [proposal.manifest]);
  // Drawn at the width of the card: at a fixed 260 px a map read as a stamp.
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      <div style={rowStyle}>
        <TbPuzzle size={16} style={iconStyle} />
        <div style={{ minWidth: 0 }}>
          <div style={titleStyle}>{proposal.manifest.name}</div>
          <div style={metaStyle}>New custom visual · {fieldLabels(proposal.dataBinding, model)}</div>
          {proposal.rationale ? <div style={rationaleStyle}>{proposal.rationale}</div> : null}
        </div>
      </div>
      <div ref={boxRef} style={previewStyle}>
        {fetched.loading ? <div style={loadingStyle}>Loading preview…</div> : width > 0 ? (
          <CustomVisualWidget inlineBundle={proposal.visualJs} data={data} config={config} chartWidth={width} chartHeight={PREVIEW_HEIGHT} />
        ) : null}
      </div>
      <div style={metaStyle}>{real || fetched.loading ? 'Preview on your data.' : 'Preview on sample data.'} The visual runs sandboxed, with no network access.</div>
      <button style={linkBtn} onClick={() => setShowCode((v) => !v)}>{showCode ? 'Hide the code' : 'Review the code'}</button>
      {showCode && <pre style={codeStyle}>{proposal.visualJs}</pre>}
    </>
  );
}

// A proposal is inert until the author applies it. Everything shown here came
// from a language model, so it is rendered as plain text, never as markup.
export default function ProposalCard({ proposal, model, widgets, reportId, settings, onApply, onOutcome }) {
  const [state, setCardState] = useState('open'); // open | applied | reverted | dismissed
  // The conversation remembers what became of the card: the next turn tells
  // the model whether its proposal was taken or turned down.
  const setState = (next) => { setCardState(next); onOutcome?.(next); };
  // What applying handed back: a note, and a way to undo the part Ctrl+Z
  // cannot reach (report settings live outside the undo stack).
  const [outcome, setOutcome] = useState(null);
  const [busy, setBusy] = useState(false);
  // The lines the author unticked, by choice key (see designChoice).
  const [dropped, setDropped] = useState(() => new Set());
  // The previews draw with the fields the card defines, not saved yet: the
  // server compiles them again from their closed arguments.
  const { previewModel, previewSettings } = useMemo(() => {
    const own = (list) => (Array.isArray(list) ? list : []).map(({ redefines: _r, ...f }) => f);
    const measures = own(proposal.measures);
    const dimensions = own(proposal.dimensions);
    if (!measures.length && !dimensions.length) return { previewModel: model, previewSettings: settings };
    const without = (list, by) => (list || []).filter((f) => !by.some((x) => x.name === f.name));
    return {
      previewModel: model && {
        ...model,
        measures: [...without(model.measures, measures), ...measures],
        dimensions: [...without(model.dimensions, dimensions), ...dimensions],
      },
      previewSettings: {
        ...(settings || {}),
        extraMeasures: [...without(settings?.extraMeasures, measures), ...measures],
        extraDimensions: [...without(settings?.extraDimensions, dimensions), ...dimensions],
      },
    };
  }, [proposal.measures, proposal.dimensions, model, settings]);

  if (state === 'dismissed') return <div style={doneStyle}>Proposal dismissed</div>;

  const apply = async () => {
    setBusy(true);
    const result = await onApply(kept);
    setBusy(false);
    if (!result) return;
    setOutcome(result);
    // Kept in part, the next turn tells the model what was turned down.
    setCardState('applied');
    onOutcome?.(dropped.size ? { status: 'partial', kept } : 'applied');
  };
  const revertSettings = () => {
    outcome.revertSettings();
    setState('reverted');
  };

  const isDesign = proposal.kind === 'design';
  const isVisual = proposal.kind === 'customVisual';
  // A widget of another page is not in `widgets`: the server names it on the operation.
  const titleOf = (id, op) => widgets?.[id]?.config?.title || op?.title || WIDGET_TYPES[widgets?.[id]?.type]?.label || 'Widget';
  // A whole-page arrangement is one decision, not twelve: past a few, the
  // moves read as a single line and the pixel detail stays out of the card.
  const moves = isDesign ? proposal.ops.filter((op) => op.op === 'move') : [];
  const kept = keepChoices(proposal, dropped);
  const count = isDesign ? kept.ops.length : (kept.widgets || []).length;
  const lineCount = isDesign
    ? new Set(proposal.ops.map((op, i) => designChoice(op, i, moves.length))).size
    : (proposal.widgets || []).length;
  const choiceFor = (key) => (state === 'open' && lineCount > 1 ? {
    kept: !dropped.has(key),
    toggle: () => setDropped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    }),
  } : null);
  // Measures the card defines; alone, saving them is the whole card.
  const newMeasures = proposal.kind === 'widgets' && Array.isArray(proposal.measures) ? proposal.measures : [];
  const newDimensions = proposal.kind === 'widgets' && Array.isArray(proposal.dimensions) ? proposal.dimensions : [];
  const measuresOnly = newMeasures.length + newDimensions.length > 0 && !(proposal.widgets || []).length;
  const nothingKept = !isVisual && !count && !measuresOnly;
  const faded = (key) => (dropped.has(key) ? droppedStyle : null);
  // Same for a palette: one rule applied to the page, shown as one line.
  const schemeOps = isDesign ? proposal.ops.filter((op) => op.fromScheme) : [];
  const schemeColors = schemeOps.find((op) => op.set?.palette)?.set.palette || [];
  // Colors the server put right so the result can be read (a theme switch
  // strands every hex fixed under the old theme): one line, not a list of hexes.
  const readabilityOps = isDesign ? proposal.ops.filter((op) => op.fromReadability) : [];
  const listedOps = (proposal.ops || []).map((op, i) => ({ op, key: designChoice(op, i, moves.length) })).filter(({ key }) => key.startsWith('op'));
  let applyLabel = count > 1 ? `Add ${count} visuals` : 'Add visual';
  if (isDesign) applyLabel = `Apply ${count} change${count > 1 ? 's' : ''}`;
  if (isVisual) applyLabel = 'Add to library & insert';
  if (measuresOnly) {
    const n = newMeasures.length + newDimensions.length;
    const what = !newDimensions.length ? 'measure' : !newMeasures.length ? 'dimension' : 'field';
    applyLabel = `Save ${n > 1 ? `${n} ${what}s` : what}`;
  }

  return (
    <div style={cardStyle}>
      {isDesign && proposal.summary ? <div style={rationaleStyle}>{proposal.summary}</div> : null}
      {describeUnderstood(proposal.understood, model) ? <div style={rationaleStyle}>{describeUnderstood(proposal.understood, model)}</div> : null}
      {isDesign && proposal.advice?.length ? (
        <div style={adviceStyle}>
          <div style={adviceTitleStyle}><TbBulb size={13} /> For you to decide</div>
          {proposal.advice.map((a, i) => <div key={i}>{a}</div>)}
        </div>
      ) : null}
      {isVisual && state === 'open' ? <VisualPreview proposal={proposal} model={model} reportId={reportId} settings={settings} /> : null}
      {isVisual && state !== 'open' ? <div style={titleStyle}>{proposal.manifest.name}</div> : null}
      {isDesign && moves.length > MAX_LISTED_MOVES ? (
        <div style={{ ...rowStyle, ...faded('layout') }}>
          <Choice choice={choiceFor('layout')} />
          <TbArrowsMove size={15} style={iconStyle} />
          <div style={{ minWidth: 0 }}>
            <div style={titleStyle}>New page layout</div>
            <div style={metaStyle}>Moves and resizes {moves.length} widgets: {moves.map((op) => titleOf(op.widgetId)).join(' · ')}</div>
          </div>
        </div>
      ) : null}
      {schemeOps.length > 0 ? (
        <div style={{ ...rowStyle, ...faded('scheme') }}>
          <Choice choice={choiceFor('scheme')} />
          <TbPalette size={15} style={iconStyle} />
          <div style={{ minWidth: 0 }}>
            <div style={titleStyle}>Color rule: {proposal.colorScheme}</div>
            <div style={metaStyle}>
              {schemeColors.slice(0, 10).map((c, i) => <span key={i} style={swatchStyle(c)} />)}
              {' '}on {schemeOps.length} widget{schemeOps.length > 1 ? 's' : ''} — one color per measure, a single hue for ordered series, distinct hues for categories
            </div>
          </div>
        </div>
      ) : null}
      {readabilityOps.length > 0 ? (
        <div style={{ ...rowStyle, ...faded('readability') }}>
          <Choice choice={choiceFor('readability')} />
          <TbEye size={15} style={iconStyle} />
          <div style={{ minWidth: 0 }}>
            <div style={titleStyle}>Readability</div>
            <div style={metaStyle}>Text and background colors adjusted on {readabilityOps.length} widget{readabilityOps.length > 1 ? 's' : ''} so everything stays readable</div>
          </div>
        </div>
      ) : null}
      {newMeasures.map((m, i) => (
        <div key={`m${i}`} style={rowStyle}>
          <TbMathFunction size={15} style={iconStyle} />
          <div style={{ minWidth: 0 }}>
            <div style={titleStyle}>{m.label || m.name}</div>
            <div style={metaStyle}>New measure{m.description ? ` — ${m.description}` : ''}</div>
          </div>
        </div>
      ))}
      {newDimensions.map((d, i) => (
        <div key={`d${i}`} style={rowStyle}>
          <TbCategory size={15} style={iconStyle} />
          <div style={{ minWidth: 0 }}>
            <div style={titleStyle}>{d.label || d.name}</div>
            <div style={metaStyle}>New dimension{d.description ? ` — ${d.description}` : ''}</div>
          </div>
        </div>
      ))}
      {isDesign
        ? listedOps.map(({ op, key }) => <DesignOp key={key} op={op} titleOf={titleOf} choice={choiceFor(key)} />)
        : (proposal.widgets || []).map((w, i) => {
          const Icon = WIDGET_TYPES[w.type]?.icon || TbPlus;
          return (
            <div key={i} style={{ ...widgetBlockStyle, ...faded(`w${i}`) }}>
              <div style={rowStyle}>
                <Choice choice={choiceFor(`w${i}`)} />
                <Icon size={16} style={iconStyle} />
                <div style={{ minWidth: 0 }}>
                  <div style={titleStyle}>{w.config?.title || (w.type === 'text' ? String(w.data?.text || '').slice(0, 60) : '') || (w.type === 'image' ? w.config?.alt : '') || WIDGET_TYPES[w.type]?.label || w.type}</div>
                  <div style={metaStyle}>{fieldLabels(w.dataBinding, model)}</div>
                  {describeShaping(w.dataBinding, model) ? <div style={metaStyle}>{describeShaping(w.dataBinding, model)}</div> : null}
                  {w.rationale ? <div style={rationaleStyle}>{w.rationale}</div> : null}
                </div>
              </div>
              {/* Once applied the visual is on the page: a second copy here
                  would only keep a query alive for nothing. */}
              {state === 'open' && !dropped.has(`w${i}`) && WIDGET_TYPES[w.type] ? <WidgetPreview widget={w} model={previewModel} reportId={reportId} settings={previewSettings} /> : null}
            </div>
          );
        })}
      {state === 'open' ? (
        <div style={actionsStyle}>
          <button style={quietBtn} onClick={() => setState('dismissed')} disabled={busy}>Dismiss</button>
          <button style={{ ...applyBtn, opacity: busy || nothingKept ? 0.6 : 1 }} onClick={apply} disabled={busy || nothingKept}
            title={nothingKept ? 'Tick at least one change to apply' : undefined}>
            {isDesign ? <TbCheck size={13} /> : <TbPlus size={13} />} {applyLabel}
          </button>
        </div>
      ) : (
        <div style={doneStyle}>
          <TbCheck size={13} />
          <span>{outcome?.note}</span>
          {state === 'applied' && outcome?.revertSettings && (
            <button style={quietBtn} onClick={revertSettings} title="Ctrl+Z does not cover report settings: this puts them back as they were before this proposal">
              <TbArrowBackUp size={13} /> Revert {outcome.revertWhat || 'theme'}
            </button>
          )}
          {state === 'reverted' && <span>The {outcome?.revertWhat || 'theme'} is back as it was. Ctrl+Z undoes the rest.</span>}
        </div>
      )}
    </div>
  );
}
