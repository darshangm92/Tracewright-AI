// Service worker entry: message router, job runner wiring, tab listeners (section 3).
import { STORAGE_KEYS } from '../shared/constants.js';
import { redact } from '../shared/redact.js';
import * as recorder from './recorder.js';
import * as library from './library.js';
import * as metadata from './metadata.js';
import { idbDeleteAll } from './idb.js';
import { startJob, cancelJob, registerRunner, recoverInterruptedJobs } from './jobs.js';
import { runGenerate } from './generate.js';
import { runAutomate } from './automate.js';
import { runReview, runRegenerate } from './quality.js';
import * as history from './history.js';
import { runFixLocator } from './fix-locator.js';
import { runBugReport } from './bugreport.js';
import { runDataSetup } from './datasetup.js';
import { runCompare } from './compare.js';
import { prune as pruneShots, deleteAllShots } from './screenshots.js';
import { verifyTab, highlightTab, clearTab, areaTab } from './verify.js';
import { listModels, listLocalModels, callModel } from './llm/groq.js';
import { isLocalModel } from '../shared/local-model.js';
import { getSettings, getApiKey, saveApiKeyAndVersion, keyVersion, noteKeyOutcome, keyStatus, allKeyStatus, setLocal, getLocal, serial, unlockKey, lockKey, encryptStoredKey, decryptStoredKey } from './store.js';
import { CLOUD_PROVIDERS, providerInfo, optionalProviderPermissions } from '../shared/providers.js';
import { checkHostAccess } from './model-call.js';
import { authOutcome } from '../shared/key-state.js';
import { ensureMilestones, markFromPanel } from './onboarding.js';

registerRunner('generate', runGenerate);
registerRunner('automate', runAutomate);
registerRunner('review', runReview);
registerRunner('regenerate', runRegenerate);
registerRunner('fixLocator', runFixLocator);
registerRunner('bugReport', runBugReport);
registerRunner('dataSetup', runDataSetup);
registerRunner('compare', runCompare);

// REC-10 / REC-09 a restarted worker resumes error capture for an active recording, and prunes screenshots.
recorder.restoreAfterRestart().catch(() => {});

// Section 3.2: a worker that starts with a "running" job in storage was restarted mid-job.
recoverInterruptedJobs();
// UX-02 / owner decision 60: the milestones record exists before the panel asks for it.
ensureMilestones().catch(() => {});

const ALL_URLS_SCRIPT_ID = 'tw-all-urls';

/** SEC-05 Register content scripts for <all_urls> after the user granted the optional permission. */
async function syncAllUrlsScript() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [ALL_URLS_SCRIPT_ID] });
  if (granted && !existing.length) {
    await chrome.scripting.registerContentScripts([{
      id: ALL_URLS_SCRIPT_ID,
      matches: ['<all_urls>'],
      js: recorder.CONTENT_FILES,
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: 'document_start',
      persistAcrossSessions: true,
    }]);
  } else if (!granted && existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [ALL_URLS_SCRIPT_ID] });
  }
  return granted;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  syncAllUrlsScript().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  recoverInterruptedJobs();
});
chrome.permissions.onRemoved.addListener(async () => {
  await syncAllUrlsScript().catch(() => {});
  // Owner decision 38: screenshots pause and stay paused until the user turns them on again.
  if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }))) await recorder.screenshotPermissionLost().catch(() => {});
});
chrome.permissions.onAdded.addListener(() => { syncAllUrlsScript().catch(() => {}); });

// REC-05 Alt+Shift+A (rebindable in chrome://extensions/shortcuts) toggles assert mode in the recorded tab.
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-assert') recorder.setAssertMode('toggle').catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => { recorder.onTabUpdated(tabId, changeInfo).catch(() => {}); });
chrome.tabs.onRemoved.addListener((tabId) => { recorder.onTabRemoved(tabId).catch(() => {}); });
// REC-12 tabs opened from a recorded tab, and moves between recorded tabs.
chrome.tabs.onCreated.addListener((tab) => { recorder.onTabCreated(tab).catch(() => {}); });
chrome.tabs.onActivated.addListener((info) => { recorder.onTabActivated(info).catch(() => {}); });

// Settings changes that matter to content scripts (unstable patterns, masking, selector config).
// GEN-13 / owner decision 31: every change to the current results updates its run history entry.
let historyTimer = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.settings]) recorder.rebroadcast().catch(() => {});
  if (area === 'local' && changes[STORAGE_KEYS.results] && changes[STORAGE_KEYS.results].newValue) {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(async () => {
      try { await history.syncFromResults(await getLocal(STORAGE_KEYS.results)); } catch { /* storage full: the run stays current */ }
    }, 250);
  }
});

/** Section 3.2: one port per job; the panel pings every 20 s and can cancel. */
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'job') return;
  port.onMessage.addListener(async (m) => {
    if (m && m.type === 'start') {
      const res = await startJob(m.kind, m.params || {}, port);
      try { port.postMessage({ type: 'started', ...res }); } catch { /* panel closed */ }
    }
  });
});

/** Messages from extension pages (the side panel), as opposed to content scripts in web pages. */
function fromExtensionPage(sender) {
  return !!sender.url && sender.url.startsWith(chrome.runtime.getURL(''));
}

/** Router for one-shot messages. Every handler returns a JSON-safe object. */
async function handle(msg, sender) {
  const type = (msg && msg.type) || '';
  // Content scripts may only send cs:* messages; everything else is panel-only (SEC-01: no key access from pages).
  if (!type.startsWith('cs:') && !fromExtensionPage(sender)) return { ok: false, error: 'Not allowed.' };
  switch (type) {
    // Content script.
    case 'cs:hello': return recorder.hello(sender);
    case 'cs:event': return recorder.addEvent(msg.event, sender);
    case 'cs:lines': return recorder.setLineSnapshot(msg.snapshot, sender);

    // Recorder (panel).
    case 'rec:start': return recorder.startRecording(msg.tabId, msg.options || {});
    case 'rec:stop': return recorder.stopRecording();
    case 'rec:clear': return recorder.clearRecording();
    case 'rec:snapshot': return recorder.takeSnapshot();
    case 'rec:context': return recorder.setContextOverride(msg.override);
    case 'rec:assertMode': return recorder.setAssertMode(!!msg.on);
    case 'rec:edit': return recorder.editSteps(msg.op);
    case 'rec:story': return recorder.setStory(msg.story);
    case 'rec:runningUser': return recorder.setRunningUser(msg.user);
    case 'rec:screenshots': return recorder.setScreenshots(!!msg.on);
    case 'rec:followTab': return recorder.followTab(msg.tabId, !!msg.follow);

    // REC-09 / SEC-08 screenshots retention.
    case 'shots:prune': await pruneShots(); return { ok: true };
    case 'shots:deleteAll': await deleteAllShots(); return { ok: true };

    // REC-08 recordings library (IndexedDB).
    case 'lib:list': return library.listLibrary();
    case 'lib:get': return library.getSaved(msg.id);
    case 'lib:save': return library.saveCurrent(msg);
    case 'lib:open': return library.openSaved(msg.id);
    case 'lib:rename': return library.renameSaved(msg.id, msg.name, msg.tags);
    case 'lib:duplicate': return library.duplicateSaved(msg.id);
    case 'lib:delete': return library.deleteSaved(msg.id);
    case 'lib:combine': return library.combineSaved(msg.a, msg.b);
    case 'lib:import': return library.importRecording(msg.text);
    case 'lib:importOpen': return library.importAndOpen(msg.text);

    // SF-08 field metadata (IndexedDB).
    case 'meta:import': return metadata.importMetadata(msg.host, msg.text);
    case 'meta:list': return metadata.listMetadata(msg.host);
    case 'meta:update': return metadata.updateMetadata(msg.key, msg.patch || {});
    case 'meta:delete': return metadata.deleteMetadata(msg.key);

    // GEN-13 run history (IndexedDB).
    case 'hist:list': return history.listRuns();
    case 'hist:get': return history.getRun(msg.id);
    case 'hist:open': return history.openRun(msg.id);
    case 'hist:rename': return history.renameRun(msg.id, msg.name);
    case 'hist:delete': return history.deleteRun(msg.id);
    case 'hist:compare': return history.compare(msg.a, msg.b, !!msg.unmask);

    // AUTO-08 locator verifier (the panel's tab).
    case 'verify:run': return verifyTab(msg.tabId, msg.locators || []);
    case 'verify:highlight': return highlightTab(msg.tabId, msg.locator);
    case 'verify:clear': return clearTab(msg.tabId);
    case 'verify:area': return areaTab(msg.tabId, msg.locator);

    // API keys (SEC-01), one per cloud provider (LLM-13, `msg.provider`, default Groq). Keys never go to content
    // scripts. Every answer carries the provider's status, and `providers` with all of them (never a key).
    case 'key:save': {
      const provider = keyProvider(msg);
      await saveApiKeyAndVersion(msg.key, !!msg.remember, msg.passphrase || '', provider);
      // LLM-13: a removed key takes that provider's model list with it.
      if (!String(msg.key || '').trim() && provider !== 'groq') await setProviderModels(provider, null);
      return { ok: true, ...(await keyAnswer(provider)) };
    }
    // SEC-01 passphrase encryption. Errors are plain sentences without the key.
    case 'key:unlock': await unlockKey(msg.passphrase, keyProvider(msg)); return { ok: true, ...(await keyAnswer(keyProvider(msg))) };
    case 'key:lock': await lockKey(keyProvider(msg)); return { ok: true, ...(await keyAnswer(keyProvider(msg))) };
    case 'key:encrypt': await encryptStoredKey(msg.passphrase, keyProvider(msg)); return { ok: true, ...(await keyAnswer(keyProvider(msg))) };
    case 'key:decrypt': await decryptStoredKey(keyProvider(msg)); return { ok: true, ...(await keyAnswer(keyProvider(msg))) };
    case 'key:status': return keyAnswer(keyProvider(msg));
    case 'key:test':
    case 'models:refresh': {
      const provider = keyProvider(msg);
      const label = providerInfo(provider).label;
      const settings = await getSettings();
      // UX-04 / owner decision 62: the version is read before the key, so the answer is attributed to this key only.
      const version = await keyVersion(provider);
      const apiKey = await getApiKey(provider);
      if (!apiKey && (await keyStatus(provider)).locked) return { ok: false, error: `Your ${label} key is locked. Unlock it in Settings.` };
      try {
        await checkHostAccess(provider, settings);
        const models = await listModels({ provider, apiKey, settings });
        await noteKeyOutcome(version, authOutcome({ ok: true, usedStoredKey: !!apiKey }), provider);
        // LLM-13: Test key also loads another provider's model list, so its models appear in the pickers at once.
        if (provider === 'groq' && msg.type === 'models:refresh') await setLocal(STORAGE_KEYS.models, { models, fetchedAt: Date.now() });
        if (provider !== 'groq') await setProviderModels(provider, { models, fetchedAt: Date.now() });
        return { ok: true, count: models.length, models };
      } catch (e) {
        await noteKeyOutcome(version, authOutcome({ ok: false, error: e, usedStoredKey: !!apiKey }), provider);
        return { ok: false, error: redact(/** @type {Error} */ (e).message, [apiKey]) };
      }
    }

    // LLM-10 / owner decision 50 the local model (Ollama on this computer). Refresh lists its models (GET, which
    // Ollama accepts without an origin check); Test sends one tiny chat request (POST, which carries this extension's
    // origin), so it shows whether OLLAMA_ORIGINS allows the extension. The test is a connection check, like Test
    // key: it is not a model operation and is not counted in usage.
    case 'local:refresh': {
      const settings = await getSettings();
      try {
        const r = await listLocalModels({ settings, extensionOrigin: extensionOrigin() });
        await setLocal(STORAGE_KEYS.localModels, { ...r, fetchedAt: Date.now() });
        return { ok: true, count: r.models.length, models: r.models };
      } catch (e) {
        return { ok: false, error: /** @type {Error} */ (e).message };
      }
    }
    case 'local:test': {
      const settings = await getSettings();
      if (!isLocalModel(msg.model)) return { ok: false, error: 'Choose a local model first.' };
      try {
        const res = await callModel(
          { task: 'localTest', model: msg.model, system: 'Connection check. Reply with the single word OK.', user: 'OK?', json: false, stream: false },
          { apiKey: '', settings: { ...settings, maxTokens: 32 }, extensionOrigin: extensionOrigin() },
        );
        return { ok: true, durationMs: res.durationMs };
      } catch (e) {
        return { ok: false, error: /** @type {Error} */ (e).message };
      }
    }

    // UX-02 / owner decision 60 getting-started milestones.
    case 'onboarding:state': return { ok: true, milestones: await ensureMilestones() };
    case 'onboarding:mark': return markFromPanel(msg);

    // Jobs.
    case 'job:cancel': return cancelJob();

    // SEC-05 optional <all_urls> grant (requested by the panel, registered here).
    case 'perm:sync': return { ok: true, granted: await syncAllUrlsScript() };

    // Settings > Clear all data.
    case 'data:clearAll': {
      await recorder.clearRecording();
      await chrome.storage.local.clear();
      await chrome.storage.session.clear();
      // Decision 65.1 rule 4: every key is gone, so the optional provider site access goes too.
      await chrome.permissions.remove({ origins: optionalProviderPermissions() }).catch(() => false);
      await idbDeleteAll(); // SEC-08: recordings library and field metadata too
      await ensureMilestones(); // UX-02: everything is gone, so this is a first run again
      return { ok: true };
    }
    default:
      return { ok: false, error: 'Unknown message.' };
  }
}

/** LLM-13 The cloud provider a key message is about (Groq when none is named). Anything else is refused. */
function keyProvider(msg) {
  const p = msg.provider || 'groq';
  if (!CLOUD_PROVIDERS.includes(p)) throw new Error('Unknown model provider.');
  return p;
}

/** SEC-01 / LLM-13 A provider's key status and every provider's, for the panel. Never a key. */
async function keyAnswer(provider) {
  return { ...(await keyStatus(provider)), provider, providers: await allKeyStatus() };
}

/** LLM-13 Store (or, with null, remove) another provider's model list. */
async function setProviderModels(provider, entry) {
  await serial(async () => {
    const all = { ...((await getLocal(STORAGE_KEYS.providerModels)) || {}) };
    if (entry) all[provider] = entry; else delete all[provider];
    await setLocal(STORAGE_KEYS.providerModels, all);
  });
}

/** Owner decision 50: this extension's origin, the exact value Ollama must allow. */
function extensionOrigin() {
  return new URL(chrome.runtime.getURL('')).origin;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: redact(e && e.message ? e.message : String(e)) }));
  return true;
});
