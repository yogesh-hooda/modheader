const browser = chrome;
const actionApi = browser.action || browser.browserAction;
const SPECIAL_CHARS = '^$&+?.()|{}[]/'.split('');
const MAX_PROFILES_IN_CLOUD = 50;
const EXTRA_REQUEST_HEADERS = new Set(['accept-language', 'accept-encoding', 'referer', 'cookie']);
const EXTRA_RESPONSE_HEADERS = new Set(['set-cookie']);
// Origin is intentionally modifiable so local apps can spoof an allowed Origin.
const UNMODIFIABLE_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'date',
  'dnt',
  'expect',
  'keep-alive',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via'
]);
const ALL_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'other'
];
let currentProfile;
let tabUrls = {};
let nextRuleId = 1;
let setupNetworkRulesTimer = null;
const storageCache = {};

const localStorage = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getItem') {
      return (key) => storageCache[key] ?? null;
    }
    if (prop === 'setItem') {
      return (key, value) => {
        storageCache[key] = String(value);
        void chrome.storage.local.set({[key]: String(value)});
      };
    }
    if (prop === 'removeItem') {
      return (key) => {
        delete storageCache[key];
        void chrome.storage.local.remove(key);
      };
    }
    return storageCache[prop] ?? null;
  },
  set(target, prop, value) {
    storageCache[prop] = String(value);
    void chrome.storage.local.set({[prop]: String(value)});
    return true;
  },
  deleteProperty(target, prop) {
    delete storageCache[prop];
    void chrome.storage.local.remove(prop);
    return true;
  }
});

async function initializeStorageState() {
  const localItems = await chrome.storage.local.get(null);
  Object.entries(localItems || {}).forEach(([key, value]) => {
    storageCache[key] = value;
  });
}

function ignoreRuntimeError() {
  void browser.runtime.lastError;
}

function getResourceTypesFromFilters(filters) {
  const types = new Set();
  let hasTypeFilters = false;
  for (const filter of filters || []) {
    if (filter.enabled && filter.type === 'types' && filter.resourceType) {
      hasTypeFilters = true;
      for (const type of filter.resourceType) {
        types.add(type);
      }
    }
  }
  return hasTypeFilters ? [...types] : ALL_RESOURCE_TYPES;
}

function getUrlRegexFilters(filters) {
  const regexFilters = [];
  for (const filter of filters || []) {
    if (filter.enabled && filter.type === 'urls' && filter.urlRegex) {
      regexFilters.push(filter.urlRegex);
    }
  }
  return regexFilters;
}

function normalizeHeaderName(name) {
  return String(name || '').trim().toLowerCase();
}

function isModifiableRequestHeader(name) {
  const normalized = normalizeHeaderName(name);
  if (!normalized) {
    return false;
  }
  if (UNMODIFIABLE_REQUEST_HEADERS.has(normalized)) {
    return false;
  }
  if (normalized.startsWith('sec-') || normalized.startsWith('proxy-')) {
    return false;
  }
  return true;
}

function getHeaderModification(header, appendMode) {
  const headerName = normalizeHeaderName(header.name);
  if (!appendMode) {
    return {header: headerName, operation: 'set', value: header.value};
  }
  const value = appendMode === 'comma' ? `,${header.value}` : header.value;
  return {header: headerName, operation: 'append', value};
}

function convertCaptureGroups(substitution) {
  return substitution.replace(/\$(\d+)/g, '\\$1');
}

function getValidLockedTabId() {
  if (!localStorage.lockedTabId) {
    return null;
  }
  const tabId = Number(localStorage.lockedTabId);
  if (!Number.isInteger(tabId) || tabId <= 0) {
    return null;
  }
  return tabId;
}

async function isRedirectRegexSupported(regex) {
  if (!browser.declarativeNetRequest.isRegexSupported) {
    return true;
  }
  try {
    const result = await browser.declarativeNetRequest.isRegexSupported(regex);
    return result.isSupported;
  } catch (error) {
    console.warn('ModHeader: could not validate redirect regex', regex, error);
    return true;
  }
}

async function buildRedirectRules(redirects) {
  const rules = [];
  if (!redirects || !redirects.length) {
    return rules;
  }

  const lockedTabId = getValidLockedTabId();
  for (const redirect of redirects) {
    if (!redirect.enabled || !redirect.fromRegex || !redirect.toUrl) {
      continue;
    }
    if (!(await isRedirectRegexSupported(redirect.fromRegex))) {
      console.warn('ModHeader: skipping unsupported redirect regex', redirect.fromRegex);
      continue;
    }
    const condition = {
      regexFilter: redirect.fromRegex,
      resourceTypes: ALL_RESOURCE_TYPES
    };
    if (lockedTabId) {
      condition.tabIds = [lockedTabId];
    }
    rules.push({
      id: nextRuleId++,
      priority: 10,
      action: {
        type: 'redirect',
        redirect: {
          regexSubstitution: convertCaptureGroups(redirect.toUrl)
        }
      },
      condition
    });
  }
  return rules;
}

function buildCookieRules(cookies) {
  const rules = [];
  if (!cookies || !cookies.length || !currentProfile) {
    return rules;
  }

  const enabledCookies = cookies.filter((cookie) => cookie.enabled && cookie.name);
  if (!enabledCookies.length) {
    return rules;
  }

  const resourceTypes = getResourceTypesFromFilters(currentProfile.filters);
  const regexFilters = getUrlRegexFilters(currentProfile.filters);
  const urlConditions = regexFilters.length ? regexFilters.map((regexFilter) => ({regexFilter})) : [{}];
  const lockedTabId = getValidLockedTabId();
  const cookieMode = currentProfile.cookieMode || 'append';

  if (cookieMode === 'set') {
    for (const urlCondition of urlConditions) {
      const condition = {
        resourceTypes,
        ...urlCondition
      };
      if (lockedTabId) {
        condition.tabIds = [lockedTabId];
      }
      rules.push({
        id: nextRuleId++,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{
            header: 'cookie',
            operation: 'set',
            value: enabledCookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
          }]
        },
        condition
      });
    }
    return rules;
  }

  for (const cookie of enabledCookies) {
    for (const urlCondition of urlConditions) {
      const condition = {
        resourceTypes,
        ...urlCondition
      };
      if (lockedTabId) {
        condition.tabIds = [lockedTabId];
      }
      rules.push({
        id: nextRuleId++,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{
            header: 'cookie',
            operation: 'append',
            value: `; ${cookie.name}=${cookie.value}`
          }]
        },
        condition
      });
    }
  }
  return rules;
}

function buildHeaderRules(headers, isResponse) {
  const rules = [];
  if (!headers.length || !currentProfile) {
    return rules;
  }

  const resourceTypes = getResourceTypesFromFilters(currentProfile.filters);
  const regexFilters = getUrlRegexFilters(currentProfile.filters);
  const urlConditions = regexFilters.length ? regexFilters.map((regexFilter) => ({regexFilter})) : [{}];
  const lockedTabId = getValidLockedTabId();

  for (const header of headers) {
    if (!header.enabled || !header.name) {
      continue;
    }
    if (!isResponse && !isModifiableRequestHeader(header.name)) {
      console.warn(
        `ModHeader: cannot modify request header "${header.name}" in Chrome MV3`
      );
      continue;
    }
    const headerModification = getHeaderModification(header, currentProfile.appendMode);
    for (const urlCondition of urlConditions) {
      const condition = {
        resourceTypes,
        ...urlCondition
      };
      if (lockedTabId) {
        condition.tabIds = [lockedTabId];
      }
      rules.push({
        id: nextRuleId++,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          [isResponse ? 'responseHeaders' : 'requestHeaders']: [headerModification]
        },
        condition
      });
    }
  }
  return rules;
}

async function clearHeaderRules() {
  const [dynamicRules, sessionRules] = await Promise.all([
    browser.declarativeNetRequest.getDynamicRules(),
    browser.declarativeNetRequest.getSessionRules()
  ]);
  const removeDynamicRuleIds = dynamicRules.map((rule) => rule.id);
  const removeSessionRuleIds = sessionRules.map((rule) => rule.id);
  const updates = [];
  if (removeDynamicRuleIds.length) {
    updates.push(browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: removeDynamicRuleIds,
      addRules: []
    }));
  }
  if (removeSessionRuleIds.length) {
    updates.push(browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: removeSessionRuleIds,
      addRules: []
    }));
  }
  if (updates.length) {
    await Promise.all(updates);
  }
}

async function applyNetworkRules(rules, useSessionRules) {
  if (!rules.length) {
    return;
  }
  if (useSessionRules) {
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [],
      addRules: rules
    });
  } else {
    await browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [],
      addRules: rules
    });
  }
}

async function applyNetworkRulesSafely(rules, useSessionRules, label) {
  if (!rules.length) {
    return {applied: 0, failed: 0};
  }

  try {
    await applyNetworkRules(rules, useSessionRules);
    console.log(`ModHeader: applied ${rules.length} ${label} rule(s)`);
    return {applied: rules.length, failed: 0};
  } catch (batchError) {
    console.warn(`ModHeader: batch apply failed for ${label}, retrying individually`, batchError);
  }

  let applied = 0;
  let failed = 0;
  for (const rule of rules) {
    try {
      await applyNetworkRules([rule], useSessionRules);
      applied++;
    } catch (error) {
      failed++;
      const headerName = rule.action?.requestHeaders?.[0]?.header
        || rule.action?.responseHeaders?.[0]?.header
        || 'unknown';
      console.warn(`ModHeader: skipped invalid ${label} rule for "${headerName}"`, error);
    }
  }
  if (applied) {
    console.log(`ModHeader: applied ${applied} ${label} rule(s)`);
  }
  if (failed) {
    console.warn(`ModHeader: ${failed} ${label} rule(s) could not be applied`);
  }
  return {applied, failed};
}

async function setupNetworkRules() {
  try {
    await clearHeaderRules();
    nextRuleId = 1;
    if (localStorage.isPaused || !currentProfile) {
      return;
    }

    const redirectRules = await buildRedirectRules(currentProfile.redirects);
    const cookieRules = buildCookieRules(currentProfile.cookies);
    const requestRules = buildHeaderRules(currentProfile.headers, false);
    const responseRules = buildHeaderRules(currentProfile.respHeaders, true);
    const headerRules = [...cookieRules, ...requestRules, ...responseRules];
    if (!redirectRules.length && !headerRules.length) {
      return;
    }

    const useSessionRules = !!getValidLockedTabId();
    try {
      await applyNetworkRulesSafely(redirectRules, useSessionRules, 'redirect');
    } catch (error) {
      console.error('ModHeader: failed to apply redirect rules', error);
    }

    try {
      await applyNetworkRulesSafely(headerRules, useSessionRules, 'header/cookie');
    } catch (error) {
      console.error('ModHeader: failed to apply header/cookie rules', error);
    }
  } catch (error) {
    console.error('ModHeader: failed to apply network rules', error);
  }
}

function scheduleSetupNetworkRules() {
  clearTimeout(setupNetworkRulesTimer);
  setupNetworkRulesTimer = setTimeout(() => {
    void setupNetworkRules();
  }, 50);
}

function countActiveRules(profile) {
  if (!profile) {
    return 0;
  }
  let count = 0;
  for (const header of profile.headers || []) {
    if (header.enabled && header.name) {
      count++;
    }
  }
  for (const header of profile.respHeaders || []) {
    if (header.enabled && header.name) {
      count++;
    }
  }
  for (const cookie of profile.cookies || []) {
    if (cookie.enabled && cookie.name) {
      count++;
    }
  }
  for (const redirect of profile.redirects || []) {
    if (redirect.enabled && redirect.fromRegex && redirect.toUrl) {
      count++;
    }
  }
  return count;
}

function loadSelectedProfile_() {
  let appendMode = false;
  let cookieMode = 'append';
  let headers = [];
  let respHeaders = [];
  let filters = [];
  let redirects = [];
  let cookies = [];
  if (localStorage.profiles) {
    let profiles;
    try {
      profiles = JSON.parse(localStorage.profiles);
    } catch (error) {
      console.error('ModHeader: failed to parse profiles', error);
      profiles = [];
    }
    if (!localStorage.selectedProfile) {
      localStorage.selectedProfile = 0;
    }
    const selectedProfile = profiles[localStorage.selectedProfile];
    if (!selectedProfile) {
      return {
        appendMode,
        cookieMode,
        headers,
        respHeaders,
        filters,
        redirects,
        cookies
      };
    }

    for (let filter of selectedProfile.filters || []) {
      if (filter.urlPattern) {
        const urlPattern = filter.urlPattern;
        const joiner = [];
        for (let i = 0; i < urlPattern.length; ++i) {
          let c = urlPattern.charAt(i);
          if (SPECIAL_CHARS.indexOf(c) >= 0) {
            c = '\\' + c;
          } else if (c == '\\') {
            c = '\\\\';
          } else if (c == '*') {
            c = '.*';
          }
          joiner.push(c);
        }
        filter.urlRegex = joiner.join('');
      }
      filters.push(filter);
    }
    appendMode = selectedProfile.appendMode;
    cookieMode = selectedProfile.cookieMode || 'append';
    headers = selectedProfile.headers || [];
    respHeaders = selectedProfile.respHeaders || [];
    cookies = selectedProfile.cookies || [];
    redirects = selectedProfile.redirects || [];
  }
  return {
    appendMode: appendMode,
    cookieMode: cookieMode,
    headers: headers,
    respHeaders: respHeaders,
    filters: filters,
    redirects: redirects,
    cookies: cookies
  };
}

function setEphemeralState(key, value) {
  if (value === undefined || value === null) {
    delete storageCache[key];
    return;
  }
  storageCache[key] = String(value);
}

function onTabUpdated(tab) {
  if (tab.active) {
    delete storageCache.currentTabUrl;
    let url = tab.url;
    if (url) {
      tabUrls[tab.id] = url;
    } else {
      url = tabUrls[tab.id];
    }
    setEphemeralState('activeTabId', tab.id);

    browser.windows.get(tab.windowId, {}, (win) => {
      ignoreRuntimeError();
      if (win && win.focused) {
        setEphemeralState('currentTabUrl', url);
      }
    });
    if (!url) {
      return;
    }
    resetBadgeAndContextMenu();
  }
}

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  onTabUpdated(tab);
});

browser.tabs.onActivated.addListener((activeInfo) => {
  browser.tabs.get(activeInfo.tabId, (tab) => {
    ignoreRuntimeError();
    if (tab) {
      onTabUpdated(tab);
    }
  });
});

browser.windows.onFocusChanged.addListener((windowId) => {
  if (windowId == browser.windows.WINDOW_ID_NONE) {
    return;
  }
  browser.windows.get(windowId, {populate: true}, (win) => {
    ignoreRuntimeError();
    if (!win || !win.tabs) {
      return;
    }
    for (let tab of win.tabs) {
      onTabUpdated(tab);
    }
  });
});

function saveStorageToCloud() {
  browser.storage.sync.get(null, (items) => {
    const keys = items ? Object.keys(items) : [];
    keys.sort();
    if (keys.length == 0 ||
        items[keys[keys.length - 1]] != localStorage.profiles) {
      const data = {};
      data[Date.now()] = localStorage.profiles;
      browser.storage.sync.set(data);
      localStorage.savedToCloud = true;
    }
    if (keys.length >= MAX_PROFILES_IN_CLOUD) {
      browser.storage.sync.remove(keys.slice(0, keys.length - MAX_PROFILES_IN_CLOUD));
    }
  });
}

function createContextMenu() {
  if (localStorage.isPaused) {
    browser.contextMenus.update('pause', {
      title: 'Unpause ModHeader',
      contexts: ['action']
    }, ignoreRuntimeError);
  } else {
    browser.contextMenus.update('pause', {
      title: 'Pause ModHeader',
      contexts: ['action']
    }, ignoreRuntimeError);
  }
  if (localStorage.lockedTabId) {
    browser.contextMenus.update('lock', {
      title: 'Unlock to all tabs',
      contexts: ['action']
    }, ignoreRuntimeError);
  } else {
    browser.contextMenus.update('lock', {
      title: 'Lock to this tab',
      contexts: ['action']
    }, ignoreRuntimeError);
  }
}

function resetBadgeAndContextMenu() {
  if (localStorage.isPaused) {
    actionApi.setIcon({path: 'icon_bw.png'});
    actionApi.setBadgeText({text: '\u275A\u275A'});
    actionApi.setBadgeBackgroundColor({color: '#666'});
  } else {
    const numActiveRules = countActiveRules(currentProfile);
    if (numActiveRules == 0) {
      actionApi.setBadgeText({text: ''});
      actionApi.setIcon({path: 'icon_bw.png'});
    } else if (localStorage.lockedTabId
        && localStorage.lockedTabId != localStorage.activeTabId) {
      actionApi.setIcon({path: 'icon_bw.png'});
      actionApi.setBadgeText({text: '\uD83D\uDD12'});
      actionApi.setBadgeBackgroundColor({color: '#ff8e8e'});
    } else {
      actionApi.setIcon({path: 'icon.png'});
      actionApi.setBadgeText({text: numActiveRules.toString()});
      actionApi.setBadgeBackgroundColor({color: '#db4343'});
    }
  }
  createContextMenu();
}

function refreshProfileState() {
  currentProfile = loadSelectedProfile_();
  scheduleSetupNetworkRules();
  resetBadgeAndContextMenu();
}

function onStorageChanged(changes, area) {
  if (area !== 'local') {
    return;
  }
  for (const [key, change] of Object.entries(changes)) {
    if (change.newValue === undefined) {
      delete storageCache[key];
    } else {
      storageCache[key] = change.newValue;
    }
  }
  refreshProfileState();
  if (changes.profiles) {
    saveStorageToCloud();
  }
}

browser.storage.onChanged.addListener(onStorageChanged);

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'refreshProfile') {
    refreshProfileState();
  }
});

browser.runtime.onStartup.addListener(() => {
  void startup();
});

function scheduleCloudSync() {
  setTimeout(() => {
    if (localStorage.profiles && !localStorage.savedToCloud) {
      saveStorageToCloud();
    }

    if (!localStorage.profiles) {
      browser.storage.sync.get(null, (items) => {
        ignoreRuntimeError();
        const keys = items ? Object.keys(items) : [];
        keys.sort();
        if (keys.length > 0) {
          localStorage.profiles = items[keys[keys.length - 1]];
          localStorage.savedToCloud = true;
          refreshProfileState();
        }
      });
    }
  }, 100);
}

function createContextMenuItem(id, title) {
  return new Promise((resolve) => {
    browser.contextMenus.create({
      id,
      title,
      contexts: ['action']
    }, () => {
      ignoreRuntimeError();
      resolve();
    });
  });
}

async function ensureContextMenus(forceReset) {
  if (forceReset) {
    await new Promise((resolve) => {
      browser.contextMenus.removeAll(() => {
        ignoreRuntimeError();
        resolve();
      });
    });
  }
  await createContextMenuItem('pause', 'Pause');
  await createContextMenuItem('lock', 'Lock');
}

async function startup() {
  try {
    await initializeStorageState();
    await ensureContextMenus(false);
    refreshProfileState();
    scheduleCloudSync();
  } catch (error) {
    console.error('ModHeader: service worker startup failed', error);
  }
}

browser.runtime.onInstalled.addListener(() => {
  void ensureContextMenus(true).then(() => {
    createContextMenu();
  }).catch((error) => {
    console.error('ModHeader: failed to install context menus', error);
  });
});

browser.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'pause') {
    if (localStorage.isPaused) {
      localStorage.removeItem('isPaused');
    } else {
      localStorage.isPaused = true;
    }
    refreshProfileState();
  } else if (info.menuItemId === 'lock') {
    if (localStorage.lockedTabId) {
      localStorage.removeItem('lockedTabId');
    } else {
      localStorage.lockedTabId = localStorage.activeTabId;
    }
    refreshProfileState();
  }
});

void startup().catch((error) => {
  console.error('ModHeader: unhandled startup error', error);
});
