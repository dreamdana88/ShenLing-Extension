import assert from 'node:assert/strict';
import test from 'node:test';

import { CHAT_STATE_KEY, STORAGE_VERSION } from '../src/constants.js';
import {
  buildChatBackupFilename,
  CHAT_BACKUP_FORMAT,
  CHAT_BACKUP_VERSION,
  createChatBackupPayload,
  parseAndValidateChatBackup,
  prepareImportedChatState,
  summarizeChatBackup,
} from '../src/core/chat-backup.js';
import { getChatState, restoreChatStateFromBackup } from '../src/core/settings.js';

const source = { characterId: 'role-a', characterName: '示例甲', chatId: 'fixture-a', chatName: '示例甲的聊天' };
const destination = { characterId: 'role-b', characterName: '示例乙', chatId: 'fixture-b', chatName: '示例乙的聊天' };
const time = new Date('2026-12-14T13:30:00Z');

function backup(chatState, extra = {}) {
  return { format: CHAT_BACKUP_FORMAT, backupVersion: CHAT_BACKUP_VERSION, chatState, sourceIdentity: source, ...extra };
}

test('export copies chat data, strips private settings and clears only the copy of the run lock', () => {
  const input = {
    summary: { runningTask: 'grand_memory', archiveRecords: [{ summaryMessageId: 4 }] },
    api: { profiles: [{ apiKey: 'synthetic-only' }] },
    communicationLog: { entries: ['synthetic-log'] },
    promptOverrides: { template: 'synthetic-prompt' },
    extensionSettings: { test: true },
    diary: { entries: [{ id: 'draft-1', content: '合成日记', apiKey: 'synthetic-only' }] },
    miniTheater: { results: [{ id: 'scene-1', promptContent: '合成小剧场提示', resultContent: '合成正文' }] },
  };
  const payload = createChatBackupPayload({ chatState: input, identity: source, pluginVersion: '0.17.58', exportedAt: time });
  assert.equal(payload.format, CHAT_BACKUP_FORMAT);
  assert.equal(payload.backupVersion, CHAT_BACKUP_VERSION);
  assert.equal(payload.schemaVersion, STORAGE_VERSION);
  assert.equal(payload.exportedAt, time.toISOString());
  assert.equal(payload.pluginVersion, '0.17.58');
  assert.deepEqual(payload.sourceIdentity, source);
  assert.equal(payload.chatState.summary.runningTask, 'none');
  assert.equal(input.summary.runningTask, 'grand_memory');
  assert.deepEqual(Object.keys(payload.chatState).sort(), ['diary', 'identity', 'miniTheater', 'summary']);
  assert.deepEqual(payload.chatState.diary.entries, [{ id: 'draft-1', content: '合成日记' }]);
  assert.deepEqual(payload.chatState.miniTheater.results, input.miniTheater.results);
  assert.doesNotMatch(JSON.stringify(payload), /synthetic-only|synthetic-log|synthetic-prompt/);
  payload.chatState.summary.archiveRecords[0].summaryMessageId = 8;
  assert.equal(input.summary.archiveRecords[0].summaryMessageId, 4);
});

test('backup filename uses safe characters, UTC minute and an empty-name fallback', () => {
  const identity = { characterName: '  青\\影/:*?"<>|...  ' };
  assert.equal(buildChatBackupFilename(identity, time), 'shenling-backup-青_影_-20261214-1330.json');
  assert.equal(buildChatBackupFilename({}, time), 'shenling-backup-未知角色-20261214-1330.json');
});

test('invalid JSON, shapes and versions return structured errors without applying data', () => {
  const samples = [
    '{', 'null', '[]',
    JSON.stringify(backup({}, { format: 'foreign-format' })),
    JSON.stringify(backup({}, { backupVersion: 2 })),
    JSON.stringify(backup({}, { schemaVersion: STORAGE_VERSION + 1 })),
    JSON.stringify(backup(undefined)), JSON.stringify(backup([])),
    JSON.stringify(backup({ outline: { chapters: {} } })),
    JSON.stringify(backup({ outline: { chapters: [{ conditions: [null] }] } })),
    JSON.stringify(backup({ diary: { entries: [null] } })),
    JSON.stringify(backup({ memoir: { pending: { candidates: '三' } } })),
  ];
  for (const raw of samples) {
    const result = parseAndValidateChatBackup(raw);
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, 'string');
  }
  assert.equal(parseAndValidateChatBackup('\uFEFF' + JSON.stringify(backup({}))).ok, true);
});

test('preview shows counts for all exported modules with zeros for absent data', () => {
  const raw = backup({
    summary: { archiveRecords: [{}] },
    outline: { chapters: [{}, {}] },
    emotionProfiles: { profiles: { 甲: {} } },
    affectionSystem: { profiles: { 甲: {}, 乙: {} } },
    memoir: { entries: [{}], pending: { candidates: [{}, {}] }, capture: { drafts: [{}, {}, {}] } },
    diary: { books: [{}], entries: [{}, {}] },
    miniTheater: { results: [{}] },
    schedule: { current: { days: [{ day: 1 }] } },
  }, { exportedAt: time.toISOString(), pluginVersion: '0.17.58' });
  const parsed = parseAndValidateChatBackup(JSON.stringify(raw));
  assert.equal(parsed.ok, true);
  const summary = summarizeChatBackup(parsed.payload, destination);
  assert.equal(summary.isCrossChat, true);
  assert.deepEqual(summary.targetIdentity, destination);
  assert.deepEqual(summary.sourceIdentity, source);
  assert.equal(summary.exportedAt, time.toISOString());
  assert.equal(summary.pluginVersion, '0.17.58');
  assert.deepEqual(summary.counts, {
    emotionProfiles: 1, affectionProfiles: 2, outlineChapters: 2, memoirEntries: 1, memoirPending: 2, captureDrafts: 3,
    diaryBooks: 1, diaryEntries: 2, theaterResults: 1, archiveRecords: 1, hasSchedule: true,
  });
  assert.equal(summarizeChatBackup(parsed.payload, source).isCrossChat, false);
  assert.equal(summarizeChatBackup(parsed.payload, { ...destination, chatId: source.chatId }).isCrossChat, true);
  assert.equal(summarizeChatBackup(backup({}), destination).counts.captureDrafts, 0);
  assert.equal(summarizeChatBackup(backup({}), destination).counts.hasSchedule, false);
});

test('prepare refreshes identity and drops original binding only on cross-chat restore', () => {
  const bindingDecision = { chatId: source.chatId, worldbookName: '示例世界书', mode: 'reuse' };
  const payload = backup({
    summary: { runningTask: 'legacy_grand_memory' },
    memoir: { worldbookName: '示例世界书', bindingDecision, entries: [{ memoirId: 'entry-1' }] },
    outline: { chapters: [{ id: 'old-1' }] },
  });
  const same = prepareImportedChatState(payload, source);
  const cross = prepareImportedChatState(payload, destination);
  assert.deepEqual(same.memoir.bindingDecision, bindingDecision);
  assert.equal(cross.memoir.bindingDecision, null);
  assert.deepEqual(cross.memoir.entries, payload.chatState.memoir.entries);
  assert.equal(same.summary.runningTask, 'none');
  assert.equal(cross.summary.runningTask, 'none');
  assert.deepEqual(cross.identity, destination);
  assert.deepEqual(cross.outline.chapters[0], { id: 'old-1', conditions: [], keyEvents: [] });
  assert.equal(payload.chatState.summary.runningTask, 'legacy_grand_memory');
  assert.deepEqual(payload.chatState.memoir.bindingDecision, bindingDecision);
});

function fixtureChat(identity, state, saveMetadata) {
  return {
    characterId: identity.characterId, name2: identity.characterName, chatId: identity.chatId,
    chat: [{ mes: '合成楼层正文' }],
    chatMetadata: { [CHAT_STATE_KEY]: state, anotherExtension: { preserved: true } },
    extensionSettings: { example: { preserved: true } },
    saveSettingsDebounced: () => assert.fail('must not save global settings'),
    saveMetadata,
  };
}

test('production normalization and restore keep other chat metadata, message bodies and global settings untouched', async () => {
  let saves = 0;
  const target = fixtureChat(destination, { diary: { entries: [{ id: 'replaced' }] } }, () => { saves++; });
  const another = fixtureChat(source, { diary: { entries: [{ id: 'other-chat' }] } });
  const original = globalThis.SillyTavern;
  try {
    globalThis.SillyTavern = { getContext: () => target };
    const parsed = parseAndValidateChatBackup(JSON.stringify(backup({ summary: { pending: { old: true } }, diary: { entries: [{ id: 'restored' }] } })));
    assert.equal(parsed.ok, true);
    assert.equal(target.chatMetadata[CHAT_STATE_KEY].diary.entries[0].id, 'replaced');
    await restoreChatStateFromBackup(prepareImportedChatState(parsed.payload, destination));
    const reread = getChatState();
    assert.equal(saves, 1);
    assert.equal(reread.schemaVersion, STORAGE_VERSION);
    assert.equal(reread.identity.chatId, destination.chatId);
    assert.equal(reread.summary.runningTask, 'none');
    assert.equal(Object.hasOwn(reread.summary, 'pending'), false);
    assert.deepEqual(reread.outline.chapters, []);
    assert.deepEqual(reread.diary.books, []);
    assert.deepEqual(reread.diary.entries, [{ id: 'restored' }]);
    assert.deepEqual(target.extensionSettings, { example: { preserved: true } });
    assert.equal(target.chat[0].mes, '合成楼层正文');
    assert.deepEqual(target.chatMetadata.anotherExtension, { preserved: true });
    assert.equal(another.chatMetadata[CHAT_STATE_KEY].diary.entries[0].id, 'other-chat');
  } finally {
    if (original === undefined) delete globalThis.SillyTavern;
    else globalThis.SillyTavern = original;
  }
});

test('restore without a chat persistence API leaves the original untouched', async () => {
  const previous = { diary: { entries: [{ id: 'original' }] } };
  const original = globalThis.SillyTavern;
  const target = fixtureChat(destination, previous);
  try {
    globalThis.SillyTavern = { getContext: () => target };
    await assert.rejects(restoreChatStateFromBackup(prepareImportedChatState(backup({}), destination)), /没有可用的保存接口/);
    assert.equal(target.chatMetadata[CHAT_STATE_KEY], previous);
  } finally {
    if (original === undefined) delete globalThis.SillyTavern;
    else globalThis.SillyTavern = original;
  }
});

test('rejected host save restores only the captured metadata even after the displayed chat changes', async () => {
  const previous = { diary: { entries: [{ id: 'original' }] } };
  const anotherState = { diary: { entries: [{ id: 'other-chat' }] } };
  const original = globalThis.SillyTavern;
  const another = fixtureChat(source, anotherState, () => assert.fail('must not save the other chat'));
  const target = fixtureChat(destination, previous, async () => {
    current = another;
    throw new Error('synthetic host save failed');
  });
  let current = target;
  try {
    globalThis.SillyTavern = { getContext: () => current };
    await assert.rejects(restoreChatStateFromBackup(prepareImportedChatState(backup({}), destination)), /未能完成恢复/);
    assert.equal(target.chatMetadata[CHAT_STATE_KEY], previous);
    assert.equal(another.chatMetadata[CHAT_STATE_KEY], anotherState);

  } finally {
    if (original === undefined) delete globalThis.SillyTavern;
    else globalThis.SillyTavern = original;
  }
});
