// `recall_conversations`: what the user said to the assistants before — this
// one or another (report editor, AI studio, Let's Talk, model editor, Help) —
// for every assistant, as a kit like the data catalog's: tools, the lines of
// the prompt that go with them, and their execution. The search itself is
// handed in by the route (`deps.recall`), bound to the user who asks: the kit
// cannot name another user, nor reach their conversations.

const RECALL_CONVERSATIONS = {
  name: 'recall_conversations',
  description: "Search the user's own earlier conversations with the OpenReport assistants (this one and the others: report editor, AI studio, Let's Talk, model editor, Help). Returns matching exchanges, words only. Use it when the user refers to something said before (\"like last time\", \"the KPI we talked about\", \"what did you tell me about…\") or when an earlier decision would change your answer.",
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'A few words to look for (a measure, a report, a topic); empty for the latest conversations' },
    },
    required: ['query'],
  },
};

const PROMPT = [
  "- The user's earlier conversations with the assistants are theirs to come back to: when they refer to something said before, or ask what was decided, call `recall_conversations` first. Say where it comes from (\"in Let's Talk, on 3 May, you asked…\"). It holds words, never figures read from the data: re-read any figure you quote. Never assume a conversation exists without having found it.",
];

function memoryKit(recall) {
  if (typeof recall !== 'function') return { tools: [], lines: [], handles: () => false, execute: async () => ({ error: 'Not available' }) };
  return {
    tools: [RECALL_CONVERSATIONS],
    lines: PROMPT,
    handles: (name) => name === 'recall_conversations',
    execute: async (call) => {
      try {
        const query = String((call.args && call.args.query) || '').slice(0, 200);
        const conversations = await recall(query);
        return conversations.length ? { conversations } : { conversations: [], note: 'Nothing found in the earlier conversations.' };
      } catch (err) {
        console.error('[recall_conversations]', err && err.message);
        return { error: 'The earlier conversations could not be read' };
      }
    },
  };
}

module.exports = { memoryKit, RECALL_CONVERSATIONS };
