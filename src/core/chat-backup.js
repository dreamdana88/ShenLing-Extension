import { PLUGIN_VERSION, STORAGE_VERSION } from '../constants.js';
import { defaultChatState } from './settings.js';
import { isPlainObject } from '../utils/text.js';

export const CHAT_BACKUP_FORMAT = 'shenling-chat-backup';
export const CHAT_BACKUP_VERSION = 1;

const identityKeys = ['characterId', 'characterName', 'chatId', 'chatName'];
const excludedKeys = new Set([
  '__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'tojson',
  'apikey', 'api', 'apiprofiles', 'apiprofile', 'communicationlog',
  'extension_settings', 'extensionsettings', 'globalsettings', 'promptoverrides',
]);

function backupValue(key, value) {
  return excludedKeys.has(key.toLowerCase()) || /^(?:api[-_]?key|authorization)$/i.test(key) ? undefined : value;
}

function cleanIdentity(identity) {
  return Object.fromEntries(identityKeys.map(key => {
    const value = identity?.[key];
    return [key, ['string', 'number'].includes(typeof value) ? String(value) : ''];
  }));
}

function copyChatState(state) {
  // 备份只承认插件聊天状态根字段；保留各模块本身的可移植数据与版本内扩展字段。
  const data = Object.fromEntries(Object.keys(defaultChatState)
    .filter(key => Object.hasOwn(state, key))
    .map(key => [key, state[key]]));
  return JSON.parse(JSON.stringify(data, backupValue));
}

function clearRunningTask(state) {
  state.summary = { ...state.summary, runningTask: 'none' };
}

export function createChatBackupPayload({ chatState, identity, pluginVersion = PLUGIN_VERSION, exportedAt = new Date() }) {
  const sourceIdentity = cleanIdentity(identity ?? chatState?.identity);
  const snapshot = copyChatState(chatState ?? {});
  snapshot.identity = sourceIdentity;
  clearRunningTask(snapshot);
  return {
    format: CHAT_BACKUP_FORMAT,
    backupVersion: CHAT_BACKUP_VERSION,
    exportedAt: new Date(exportedAt).toISOString(),
    pluginVersion,
    schemaVersion: STORAGE_VERSION,
    sourceIdentity,
    chatState: snapshot,
  };
}

export function buildChatBackupFilename(identity, date = new Date()) {
  const name = Array.from(cleanIdentity(identity).characterName.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_').trim())
    .slice(0, 60).join('').replace(/[. ]+$/, '') || '未知角色';
  const timestamp = new Date(date).toISOString();
  const day = timestamp.slice(0, 10).replaceAll('-', '');
  const time = timestamp.slice(11, 16).replace(':', '');
  return `shenling-backup-${name}-${day}-${time}.json`;
}

function expectedContainers(value, defaults) {
  if (Array.isArray(defaults)) return Array.isArray(value);
  if (!isPlainObject(defaults)) return true;
  return isPlainObject(value) && Object.keys(defaults).every(key => (
    !Object.hasOwn(value, key) || expectedContainers(value[key], defaults[key])
  ));
}

function validModuleRecords(state) {
  const recordArrays = [
    state.summary?.archiveRecords, state.outline?.chapters, state.memoir?.entries,
    state.memoir?.pending?.candidates, state.memoir?.capture?.drafts,
    state.diary?.books, state.diary?.entries, state.miniTheater?.results,
  ];
  return recordArrays.every(records => records === undefined || (Array.isArray(records) && records.every(isPlainObject)))
    && (state.memoir?.pending == null || isPlainObject(state.memoir.pending))
    && (state.memoir?.bindingDecision == null || isPlainObject(state.memoir.bindingDecision))
    && (state.schedule?.current == null || isPlainObject(state.schedule.current))
    && (state.outline?.chapters ?? []).every(chapter =>
      (chapter.keyEvents === undefined || Array.isArray(chapter.keyEvents))
      && (chapter.conditions === undefined || (Array.isArray(chapter.conditions) && chapter.conditions.every(isPlainObject))));
}

export function parseAndValidateChatBackup(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText ?? '').replace(/^\uFEFF/, ''), backupValue);
  } catch {
    return { ok: false, error: '无法读取 JSON，请选择完整的蜃灵助手聊天备份文件。' };
  }
  if (!isPlainObject(parsed) || parsed.format !== CHAT_BACKUP_FORMAT) {
    return { ok: false, error: '这个文件不是蜃灵助手聊天备份。' };
  }
  if (parsed.backupVersion !== CHAT_BACKUP_VERSION) {
    return { ok: false, error: '暂不支持此备份格式版本。' };
  }
  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== STORAGE_VERSION) {
    return { ok: false, error: '备份使用了当前蜃灵助手不支持的数据版本。' };
  }
  const state = parsed.chatState;
  if (!isPlainObject(state) || !expectedContainers(state, defaultChatState) || !validModuleRecords(state)) {
    return { ok: false, error: '备份里的聊天数据缺失或模块结构异常，未修改当前聊天。' };
  }
  const payload = {
    format: CHAT_BACKUP_FORMAT,
    backupVersion: CHAT_BACKUP_VERSION,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
    pluginVersion: typeof parsed.pluginVersion === 'string' ? parsed.pluginVersion : '',
    schemaVersion: STORAGE_VERSION,
    sourceIdentity: cleanIdentity(parsed.sourceIdentity),
    chatState: copyChatState(state),
  };
  return { ok: true, payload, summary: summarizeChatBackup(payload) };
}

function isCrossChat(source, target) {
  return !source.chatId || source.chatId !== target.chatId
    || Boolean(source.characterId && target.characterId && source.characterId !== target.characterId);
}

export function summarizeChatBackup(payload, currentIdentity) {
  const { sourceIdentity, chatState } = payload;
  const targetIdentity = cleanIdentity(currentIdentity);
  const { memoir, diary } = chatState;
  const arrayCount = value => Array.isArray(value) ? value.length : 0;
  const recordCount = value => isPlainObject(value) ? Object.keys(value).length : 0;
  return {
    sourceIdentity: cleanIdentity(sourceIdentity),
    targetIdentity,
    exportedAt: payload.exportedAt,
    pluginVersion: payload.pluginVersion,
    isCrossChat: currentIdentity ? isCrossChat(cleanIdentity(sourceIdentity), targetIdentity) : false,
    counts: {
      emotionProfiles: recordCount(chatState.emotionProfiles?.profiles),
      affectionProfiles: recordCount(chatState.affectionSystem?.profiles),
      outlineChapters: arrayCount(chatState.outline?.chapters),
      memoirEntries: arrayCount(memoir?.entries),
      memoirPending: arrayCount(memoir?.pending?.candidates),
      captureDrafts: arrayCount(memoir?.capture?.drafts),
      diaryBooks: arrayCount(diary?.books),
      diaryEntries: arrayCount(diary?.entries),
      theaterResults: arrayCount(chatState.miniTheater?.results),
      archiveRecords: arrayCount(chatState.summary?.archiveRecords),
      hasSchedule: Boolean(chatState.schedule?.current),
    },
  };
}

export function prepareImportedChatState(payload, currentIdentity) {
  const state = copyChatState(payload.chatState);
  const identity = cleanIdentity(currentIdentity);
  if (isCrossChat(cleanIdentity(payload.sourceIdentity), identity)) {
    state.memoir = { ...state.memoir, bindingDecision: null };
  }
  clearRunningTask(state);
  for (const chapter of state.outline?.chapters ?? []) {
    chapter.keyEvents ??= [];
    chapter.conditions ??= [];
  }
  state.identity = identity;
  return state;
}
