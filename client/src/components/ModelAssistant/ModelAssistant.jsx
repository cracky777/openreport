import { useCallback, useEffect, useRef, useState } from 'react';
import { TbArrowUp, TbPlayerStopFilled, TbChevronsRight, TbPlus, TbSettings } from 'react-icons/tb';
import RobotHead from '../RobotHead';
import { useConversationHistory, useConversationRef } from '../../hooks/useConversationHistory';
import ConversationHistory from '../AiPanel/ConversationHistory';
import { useAiChat } from '../../hooks/useAiChat';
import AssistantText from '../AiPanel/AssistantText';
import LineageCard from '../AiPanel/LineageCard';
import PersonalProvider from '../AiPanel/PersonalProvider';
import ModelProposalCard from './ModelProposalCard';
import Suggestions from '../AiPanel/Suggestions';

const MAX_INPUT_HEIGHT = 120;
const hasTables = (draft) => Object.keys(draft.tables).length > 0 || draft.available.length > 0;
// Sent for the author once the tables a card added are loaded: joins and
// fields on them can only be proposed, and checked, when their columns are known.
const CONTINUE = 'The tables are in the model now. Go on with my request: joins, table roles and fields.';
const SUGGESTIONS = [
  { label: 'Try', items: ['Pick the tables I need for sales by customer', 'Join the tables and flag the dimensions and measures', 'Arrange the diagram'] },
  { label: 'Learn the tool', items: ['What is the difference between a dimension and a measure?', 'How do I restrict rows by user (row-level security)?'] },
];

/**
 * The assistant of the model editor, in a panel on its right: joins, which
 * columns are dimensions or measures, measures, fact / dimension tables and the
 * diagram. It is shown the editor's draft as it is on screen, unsaved.
 *
 * @param {number} top          where the panel starts (under the editor's header)
 * @param {function} getDraft   () => the draft sent with each question
 * @param {function} onApply    async (proposal) => boolean
 * @param {boolean} sendInitial  send `initialRequest` rather than leave it in the box
 */
export default function ModelAssistant({ open, onClose, top, modelId, getDraft, onApply, status, onStatusChange, initialRequest = '', sendInitial = false }) {
  const getExtraBody = useCallback(() => ({ draft: getDraft() }), [getDraft]);
  const conversationRef = useConversationRef();
  const chat = useAiChat(`/ai/models/${modelId}/model-chat`, getExtraBody, undefined, { conversationRef });
  const { messages, loading, send, cancel, setOutcome } = chat;
  // Kept for the user on the server: it opens where they left it, and
  // "New conversation" files it in the history (useConversationHistory).
  const history = useConversationHistory({ surface: 'model', contextId: modelId, chats: { main: chat }, conversationRef, enabled: !!modelId });
  const reset = history.startNew;
  // A request handed over by another assistant waits in the box: the author
  // reads it and sends it. One described on the empty Reports stage was sent
  // already, by the button that said so: it is asked right away, once the
  // source's tables are listed (a new model has nothing else to show).
  const [draft, setDraft] = useState(sendInitial ? '' : initialRequest);
  const sentInitialRef = useRef(false);
  useEffect(() => {
    if (!initialRequest) return;
    if (!sendInitial) { setDraft(initialRequest); return; }
    if (sentInitialRef.current || !status?.enabled || !hasTables(getDraft())) return;
    sentInitialRef.current = true;
    send(initialRequest);
  }, [initialRequest, sendInitial, status?.enabled, getDraft, send]);
  // A card that added tables: ask again once they are loaded.
  const [pendingTables, setPendingTables] = useState(null);
  const applyProposal = useCallback(async (proposal) => {
    const ok = await onApply(proposal);
    if (ok && proposal.addTables?.length) setPendingTables(proposal.addTables);
    return ok;
  }, [onApply]);
  useEffect(() => {
    if (!pendingTables || loading) return;
    const { tables } = getDraft();
    if (!pendingTables.every((t) => tables[t])) return;
    setPendingTables(null);
    send(CONTINUE);
  }, [pendingTables, loading, getDraft, send]);
  const [editingProvider, setEditingProvider] = useState(false);
  const threadRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 250); }, [open]);

  const needsSetup = status?.reason === 'setup';
  const showProvider = (needsSetup || editingProvider) && !!status?.personal;

  const submit = async (text) => {
    const question = (text ?? draft).trim();
    if (!question || loading) return;
    setDraft('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    if (!(await send(question))) setDraft(question);
  };

  return (
    <aside style={{ ...shellStyle, top, transform: open ? 'none' : 'translateX(100%)' }} aria-label="Model assistant" aria-hidden={!open} inert={!open}>
      <header style={headerStyle}>
        <RobotHead size={26} />
        <div style={titleStyle}>Model assistant</div>
        {status?.source === 'personal' && (
          <button style={iconBtn} onClick={() => setEditingProvider((v) => !v)} title="Your AI provider" aria-label="Your AI provider"><TbSettings size={16} /></button>
        )}
        <ConversationHistory history={history} btnStyle={iconBtn} />
        <button style={iconBtn} onClick={reset} disabled={!messages.length} title="New conversation" aria-label="New conversation"><TbPlus size={16} /></button>
        <button style={foldBtn} onClick={onClose} title="Collapse assistant" aria-label="Close model assistant"><TbChevronsRight size={14} /></button>
      </header>

      {showProvider ? (
        <div style={providerStyle}>
          <PersonalProvider
            key={`${status.personal.baseUrl}|${status.personal.model}|${status.personal.hasApiKey}`}
            personal={status.personal}
            onSaved={async () => { await onStatusChange(); setEditingProvider(false); }}
            onCancel={needsSetup ? null : () => setEditingProvider(false)}
          />
        </div>
      ) : (
        <>
          <div ref={threadRef} style={threadStyle}>
            {messages.length === 0 && (
              <div style={emptyStyle}>
                <RobotHead size={40} />
                <div style={emptyTitleStyle}>What should the model look like?</div>
                <Suggestions groups={SUGGESTIONS} onPick={submit} disabled={loading} />
              </div>
            )}
            {messages.map((m, i) => (m.role === 'user' ? (
              <div key={i} style={userBubble}>{m.text}</div>
            ) : (
              <div key={i} style={assistantBody}>
                {(m.lineage || []).map((l) => <LineageCard key={l.field} lineage={l} />)}
                {m.text ? <AssistantText style={assistantText} text={m.text} /> : null}
                {(m.proposals || []).map((p, j) => (
                  <ModelProposalCard key={j} proposal={p} onApply={applyProposal} onOutcome={(outcome) => setOutcome(i, j, outcome)} />
                ))}
              </div>
            )))}
            {loading && <div style={thinkingStyle}>Thinking…</div>}
          </div>
          <div style={composerStyle}>
            <textarea
              ref={inputRef}
              style={inputStyle}
              value={draft}
              onChange={(e) => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight, MAX_INPUT_HEIGHT)}px`; }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
              placeholder="Join the tables, flag the columns…"
              maxLength={4000}
              rows={1}
              aria-label="Your request"
            />
            {loading ? (
              <button style={sendBtn(true)} onClick={cancel} title="Stop" aria-label="Stop"><TbPlayerStopFilled size={14} /></button>
            ) : (
              <button style={sendBtn(!!draft.trim())} onClick={() => submit()} disabled={!draft.trim()} title="Send" aria-label="Send"><TbArrowUp size={17} /></button>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

const shellStyle = {
  position: 'fixed', right: 0, bottom: 0, width: 400, maxWidth: '100vw', zIndex: 150,
  display: 'flex', flexDirection: 'column', background: 'var(--bg-panel)',
  borderLeft: '1px solid var(--border-default)', boxShadow: '-12px 0 32px -18px rgba(15, 23, 42, 0.3)',
  transition: 'transform 240ms cubic-bezier(0.4, 0, 0.2, 1)',
};
const headerStyle = { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--border-default)', flexShrink: 0 };
const titleStyle = { flex: 1, fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' };
const iconBtn = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, padding: 0, flexShrink: 0,
  border: 'none', borderRadius: 8, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer',
};
// The fold of every side panel (Data, the assistants): chevrons, framed.
const foldBtn = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  width: 24, height: 24, padding: 0, color: 'var(--text-muted)',
  background: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer',
};
const providerStyle = { flex: 1, minHeight: 0, overflowY: 'auto', padding: 16 };
const threadStyle = { flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 14px 8px', display: 'flex', flexDirection: 'column', gap: 14 };
const emptyStyle = { margin: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center', padding: 24 };
const emptyTitleStyle = { fontSize: 15, fontWeight: 650, color: 'var(--text-primary)' };
const userBubble = {
  alignSelf: 'flex-end', maxWidth: '85%', padding: '8px 12px', fontSize: 13, lineHeight: 1.45,
  borderRadius: '16px 16px 4px 16px', background: 'var(--accent-primary)', color: '#fff', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
};
const assistantBody = { display: 'flex', flexDirection: 'column', gap: 8 };
const assistantText = { fontSize: 13, lineHeight: 1.55, color: 'var(--text-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' };
const thinkingStyle = { fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' };
const composerStyle = {
  display: 'flex', alignItems: 'flex-end', gap: 8, margin: '8px 12px 12px', padding: '8px 8px 8px 12px', borderRadius: 14,
  border: '1px solid var(--border-default)', background: 'var(--bg-app)', flexShrink: 0,
};
const inputStyle = {
  flex: 1, minWidth: 0, resize: 'none', padding: '6px 0', fontSize: 13, lineHeight: 1.45, fontFamily: 'inherit',
  border: 'none', outline: 'none', background: 'transparent', color: 'var(--text-primary)', maxHeight: MAX_INPUT_HEIGHT,
};
const sendBtn = (active) => ({
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, flexShrink: 0,
  border: 'none', borderRadius: '50%', color: '#fff', cursor: active ? 'pointer' : 'default',
  background: active ? 'linear-gradient(135deg, var(--accent-primary) 0%, #c026d3 100%)' : 'var(--border-strong)',
});
