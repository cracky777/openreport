import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import api from '../utils/api';
import { toast } from '../components/Toast/toast';

// The conversation of an assistant, kept for the user on the server (server
// utils/ai/conversations.js): it opens where they left it, "New conversation"
// files it in the history, and the history opens an earlier one again. The
// server keeps the words and the cards, never what was read from the data:
// `reads` and images are left here.
//
// A panel may hold two engines in one conversation (the AI studio: the report
// assistant and the model assistant): each message is stored with its `part`.

const SAVE_DELAY_MS = 800;

/** A new conversation id, in a ref the chat hooks read when they send. */
export function useConversationRef() {
  const ref = useRef(null);
  if (ref.current === null) ref.current = uuidv4();
  return ref;
}

const stored = (m, part) => {
  const { reads: _reads, images: _images, ...rest } = m;
  return { ...rest, part };
};

/** The messages of every engine of the panel, as kept: one list in time order, each with its part. */
export function storedMessages(parts) {
  return parts.flatMap(([part, c]) => c.messages.map((m) => stored(m, part))).sort((a, b) => (a.at || 0) - (b.at || 0));
}

/** Each part's own messages, from a kept conversation. */
export function splitParts(messages, part) {
  return (messages || []).filter((m) => (m.part || 'main') === part).map(({ part: _p, ...m }) => m);
}

/**
 * What to do with the conversation the server has open, once read:
 * 'load' it (nothing here yet), 'adopt' its id (the tab holds the same one),
 * or 'new' (nothing open, or a question asked before it came — a request
 * handed over by another assistant — which starts a new one).
 */
export function openingChoice(here, kept, busy) {
  if (!kept?.length) return 'new';
  if (!here.length && !busy) return 'load';
  if (here.some((m) => m.at && kept.some((k) => k.at === m.at))) return 'adopt';
  return 'new';
}

/**
 * @param {string} surface        'editor' | 'studio' | 'talk' | 'model' | 'help'
 * @param {string|null} contextId the report or model the conversation is about
 * @param {{ main: object, model?: object|null }} chats  useAiChat hooks (messages, loading, replace, reset)
 * @param {{ current: string }} conversationRef from useConversationRef, given to the chats too
 * @param {boolean} enabled       false: nothing is read or kept (no subject yet)
 */
export function useConversationHistory({ surface, contextId = null, chats, conversationRef, enabled = true }) {
  const [list, setList] = useState([]);
  const [keptDays, setKeptDays] = useState(null);
  // Saving starts once the open conversation of THIS subject is read.
  const subject = `${surface}|${contextId || ''}`;
  const [readFor, setReadFor] = useState(null);
  const ready = readFor === subject;
  const lastSaved = useRef('');
  const timer = useRef(null);
  const [currentId, setCurrentId] = useState(null);
  const parts = Object.entries(chats).filter(([, c]) => !!c);
  const chatsRef = useRef(parts);
  useLayoutEffect(() => { chatsRef.current = parts; });
  // The id the chats send, and the one the history marks as open.
  const adopt = useCallback((id) => { conversationRef.current = id; setCurrentId(id); }, [conversationRef]);

  const snapshot = () => storedMessages(chatsRef.current);

  const refresh = useCallback(async () => {
    if (!enabled) return null;
    try {
      const { data } = await api.get('/ai/conversations', { params: { surface, contextId } });
      setList(data.conversations || []);
      setKeptDays(data.keptDays ?? null);
      return data;
    } catch {
      return null; // the history is a comfort: the conversation goes on without it
    }
  }, [enabled, surface, contextId]);

  const put = useCallback((messages) => {
    chatsRef.current.forEach(([part, c]) => c.replace(splitParts(messages, part)));
    lastSaved.current = JSON.stringify(messages);
  }, []);

  // Opening: the conversation left open with this assistant, on this subject.
  // A thread the tab still holds and the server does not is kept and saved.
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    refresh().then((data) => {
      if (!alive) return;
      const kept = data?.current?.messages || [];
      const choice = openingChoice(snapshot(), kept, chatsRef.current.some(([, c]) => c.loading));
      if (choice !== 'new') adopt(data.current.id);
      if (choice === 'load') put(kept);
      setReadFor(subject);
    });
    return () => { alive = false; };
  }, [enabled, refresh, put, adopt, subject]);

  // Kept as it goes, once an answer is in (not mid-turn).
  const busy = parts.some(([, c]) => c.loading);
  useEffect(() => {
    if (!enabled || !ready || busy) return undefined;
    const messages = snapshot();
    const json = JSON.stringify(messages);
    if (!messages.length || json === lastSaved.current) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api.put(`/ai/conversations/${conversationRef.current}`, { surface, contextId, messages })
        .then(() => { lastSaved.current = json; })
        .catch(() => { /* kept next time something changes */ });
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer.current);
  }, [enabled, ready, busy, chats.main?.messages, chats.model?.messages]); // eslint-disable-line react-hooks/exhaustive-deps -- snapshot() reads them through chatsRef

  /** Files the current conversation in the history and starts a new one. */
  const startNew = useCallback(async () => {
    const had = snapshot().length > 0;
    const id = conversationRef.current;
    clearTimeout(timer.current);
    chatsRef.current.forEach(([, c]) => c.reset());
    adopt(uuidv4());
    lastSaved.current = '';
    if (enabled && had) {
      try { await api.post(`/ai/conversations/${id}/archive`); } catch { /* filed on the next save of another */ }
      refresh();
    }
  }, [enabled, refresh, conversationRef, adopt]);

  /** Opens an earlier conversation from the history: it becomes the open one. */
  const open = useCallback(async (id) => {
    if (id === conversationRef.current) return;
    try {
      const { data } = await api.get(`/ai/conversations/${id}`);
      clearTimeout(timer.current);
      adopt(data.id);
      put(data.messages || []);
      lastSaved.current = '';
      await api.put(`/ai/conversations/${data.id}`, { surface, contextId, messages: data.messages || [] });
      lastSaved.current = JSON.stringify(data.messages || []);
      refresh();
    } catch {
      toast('This conversation could not be opened');
    }
  }, [surface, contextId, put, refresh, conversationRef, adopt]);

  const remove = useCallback(async (id) => {
    try {
      await api.delete(`/ai/conversations/${id}`);
    } catch {
      toast('This conversation could not be deleted');
      return;
    }
    if (id === conversationRef.current) {
      chatsRef.current.forEach(([, c]) => c.reset());
      adopt(uuidv4());
      lastSaved.current = '';
    }
    refresh();
  }, [refresh, conversationRef, adopt]);

  return { enabled, list, keptDays, currentId, refresh, startNew, open, remove };
}
