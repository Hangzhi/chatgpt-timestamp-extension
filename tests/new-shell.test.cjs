// Adapted from Adiker’s offline fixtures in Hangzhi/chatgpt-timestamp-extension#27.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8')
  .replace(/\}\)\(\);\s*$/, 'globalThis.inspect = inspectNewShellTurn; globalThis.renderTimestamp = addNewShellTimestamp;})();');
const context = vm.createContext({
  window: { location: { pathname: '/c/server-conversation' }, addEventListener() {} },
  localStorage: { getItem() { return null; } },
  document: { body: {} },
  MutationObserver: class { observe() {} },
  setTimeout() {}, setInterval() {},
});
vm.runInContext(source, context);

function fixture({ entryId = 'local-chatgpt:temporary', ownerId = entryId,
  userTime = 1793958216.62, duplicateTurn = false, unitId = 'user-1',
  role = 'user', assistantTime = 1793958220, conflictingSnapshot = false,
  navigateDuringInspection = false, entryTimes = null, noSnapshot = false,
  assistantUnitId = 'assistant-1', assistantItems = 1, selectionId = null,
  messageIds, replyFields } = {}) {
  const user = { type: 'user-message', messageId: 'user-1', serverMessageId: 'user-1' };
  const assistant = { type: 'assistant-message', messageId: 'assistant-1', phase: 'final_answer', ...replyFields };
  const turn = { messageIds, items: [user, ...Array.from({ length: assistantItems }, () => assistant)] };
  const entry = { id: 'turn-1', conversationId: entryId, turn, timestampTurns: entryTimes };
  const mapping = {
    'user-1': { id: 'user-1', message: { id: 'user-1', author: { role }, create_time: userTime } },
    'assistant-1': { id: 'assistant-1', message: { id: 'assistant-1', author: { role: 'assistant' }, create_time: assistantTime } },
  };
  const renderedTurn = { id: entry.id, turn };
  const snapshot = { renderedConversation: { mapping }, renderedTurns: duplicateTurn ? [renderedTurn, renderedTurn] : [renderedTurn] };
  const rootState = {};
  const root = { tag: 3, stateNode: rootState };
  rootState.current = root;
  const owner = { return: root, memoizedProps: { conversationId: ownerId }, memoizedState: { memoizedState: noSnapshot ? null : snapshot } };
  if (conflictingSnapshot) {
    owner.memoizedState.next = { memoizedState: {
      renderedConversation: { mapping: { ...mapping } }, renderedTurns: [renderedTurn],
    } };
  }
  const entryFiber = { return: owner, memoizedProps: { entry } };
  const leaf = { return: entryFiber };
  root.child = owner;
  owner.child = entryFiber;
  entryFiber.child = leaf;
  const unit = id => ({ getAttribute: () => id, querySelector: () => selectionId ? { getAttribute: () => selectionId } : null });
  return {
    __reactFiber$test: leaf,
    querySelector(selector) {
      if (selector.includes(':user')) {
        if (navigateDuringInspection) context.window.location.pathname = '/c/another-conversation';
        return unit(unitId);
      }
      if (selector.includes(':assistant')) return unit(assistantUnitId);
      return null;
    },
  };
}

function inspect(options) {
  context.window.location.pathname = '/c/server-conversation';
  return context.inspect(fixture(options), 'server-conversation');
}

test('resolves timestamps in local and URL-matched committed snapshots', () => {
  for (const options of [{}, { entryId: 'server-conversation' }]) {
    const result = inspect(options);
    assert.equal(result.userTimestamp, 1793958216.62);
    assert.equal(result.assistantTimestamp, 1793958220);
  }
});

test('resolves entry timestamps only for uniquely identified messages in the current conversation', () => {
  const entryTimes = [{ role: 'user', sentAtMs: 1793958216620 }, { role: 'assistant', sentAtMs: 1793958220000 }];
  const options = { entryId: 'server-conversation', noSnapshot: true, entryTimes };
  const result = inspect(options);
  assert.equal(result.userTimestamp, 1793958216.62);
  assert.equal(result.assistantTimestamp, null);
  for (const change of [
    { entryId: 'local-chatgpt:temporary' },
    { unitId: 'different-message' },
    { unitId: 'user-1 user-2' },
    { entryTimes: [...entryTimes, { role: 'user', sentAtMs: 1793958216620 }] },
    { entryTimes: [{ role: 'user', sentAtMs: null }] },
    { navigateDuringInspection: true },
  ]) assert.equal(inspect({ ...options, ...change }).userTimestamp, null, JSON.stringify(change));
  for (const change of [
    { assistantItems: 2 },
    { assistantUnitId: 'assistant-1 assistant-2' },
    { selectionId: 'assistant-2' },
  ]) assert.equal(inspect({ ...options, ...change }).assistantTimestamp, null, JSON.stringify(change));
  for (const change of [{ noSnapshot: false, duplicateTurn: true }, { noSnapshot: false, conflictingSnapshot: true }]) {
    assert.equal(inspect({ ...options, ...change }).userTimestamp, null, JSON.stringify(change));
  }
});

test('matches only a completed single reply to its own sent time without a snapshot', () => {
  const entryTimes = [{ role: 'user', sentAtMs: 1793958216620 }, { role: 'assistant', sentAtMs: 1793958220123.25 }];
  const replyFields = { completed: true, latestMessageId: 'assistant-1', sourceMessageIds: ['assistant-1'] };
  const options = { entryId: 'server-conversation', noSnapshot: true, entryTimes,
    messageIds: ['user-1', 'assistant-1'], replyFields, selectionId: 'assistant-1' };
  assert.equal(inspect(options).assistantTimestamp, entryTimes[1].sentAtMs / 1000);
  assert.equal(inspect({ ...options, noSnapshot: false }).assistantTimestamp, 1793958220);
  for (const change of [
    { messageIds: ['user-1', 'reasoning', 'assistant-1'] },
    { messageIds: ['other', 'assistant-1'] },
    { assistantUnitId: 'assistant-2' }, { selectionId: 'other' },
    { assistantUnitId: 'assistant-1 assistant-2' }, { assistantItems: 2 },
    { unitId: 'other' }, { entryId: 'local-chatgpt:temporary' },
    { navigateDuringInspection: true }, { entryTimes: [...entryTimes, entryTimes[1]] },
    ...[0, null, Infinity, '1793958220000', 1793958216619].map(sentAtMs =>
      ({ entryTimes: [entryTimes[0], { role: 'assistant', sentAtMs }] })),
    ...[{ completed: false }, { phase: 'analysis' }, { latestMessageId: 'other' },
      { sourceMessageIds: ['other', 'assistant-1'] }].map(fields =>
      ({ replyFields: { ...replyFields, ...fields } })),
  ]) assert.equal(inspect({ ...options, ...change }).assistantTimestamp, null, JSON.stringify(change));
});

test('removes a stale timestamp when the current message is ambiguous', () => {
  let removed = false;
  const existing = { remove() { removed = true; } };
  const surface = { dataset: { timestampUserAdded: 'true' }, querySelector() { return existing; } };
  context.renderTimestamp(surface, 'user', null);
  assert.equal(removed, true);
  assert.equal(surface.dataset.timestampUserAdded, undefined);
});

test('rejects mismatched owner, ambiguous turn, wrong message and wrong role', () => {
  for (const options of [
    { ownerId: 'local-chatgpt:other' },
    { duplicateTurn: true },
    { conflictingSnapshot: true },
    { unitId: 'different-message' },
    { role: 'assistant' },
    { entryId: 'local-chatgpt:' },
    { entryId: 'another-server-conversation' },
  ]) {
    const result = inspect(options);
    assert.equal(result.userTimestamp, null, JSON.stringify(options));
    assert.equal(result.assistantTimestamp, null, JSON.stringify(options));
  }
});

test('rejects results if the URL changes while inspecting the turn', () => {
  const result = inspect({ navigateDuringInspection: true });
  assert.equal(result.userTimestamp, null);
  assert.equal(result.assistantTimestamp, null);
});

test('does not display assistant timestamp when local user timestamp is missing', () => {
  const result = inspect({ userTime: null });
  assert.equal(result.userTimestamp, null);
  assert.equal(result.assistantTimestamp, null);
});

test('refreshes recycled turns without duplicating labels and respects popup settings', () => {
  const surface = () => ({
    dataset: {}, children: [],
    querySelector() { return this.children[0]; },
    insertBefore(span) {
      this.children.unshift(span);
      span.remove = () => this.children.splice(this.children.indexOf(span), 1);
    },
  });
  const prompt = surface();
  const reply = surface();
  let current = fixture();
  const turn = {
    get __reactFiber$test() { return current.__reactFiber$test; },
    querySelector(selector) {
      if (selector.includes('data-user-message-bubble')) return prompt;
      if (selector.includes('data-markdown-text-style')) return reply;
      return current.querySelector(selector);
    },
  };
  let scan, storage;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), {
    window: {
      location: { pathname: '/g/project/c/server-conversation' },
      addEventListener(name, callback) { if (name === 'storage') storage = callback; },
    },
    document: {
      body: {},
      createElement() { return { style: {} }; },
      querySelectorAll(selector) {
        if (selector.includes('data-turn-key')) return [turn];
        if (selector === '.chatgpt-timestamp') return [...prompt.children, ...reply.children];
        return [];
      },
    },
    localStorage: { getItem() { return null; } },
    MutationObserver: class { observe() {} },
    setTimeout() {}, setInterval(callback) { scan = callback; },
  });
  scan();
  scan();
  assert.equal(prompt.children.length, 1);
  assert.equal(reply.children.length, 0);
  const original = prompt.children[0].textContent;
  current = fixture({ userTime: 1793958316 });
  scan();
  assert.equal(prompt.children.length, 1);
  assert.notEqual(prompt.children[0].textContent, original);
  storage({ key: 'chatgpt-timestamps-user-only', newValue: 'false' });
  storage({ key: 'chatgpt-timestamps-24h-format', newValue: 'false' });
  assert.equal(reply.children.length, 1);
  assert.match(reply.children[0].textContent, / [AP]M$/);
  current = fixture({ entryId: 'server-conversation', noSnapshot: true,
    entryTimes: [{ role: 'user', sentAtMs: 1793958216620 }] });
  scan();
  assert.equal(prompt.children.length, 1);
  assert.equal(reply.children.length, 0);
  current = fixture({ entryId: 'different-conversation' });
  scan();
  assert.equal(prompt.children.length, 0);
});
