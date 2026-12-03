import type { ExtensionVariant } from './manifestAndPopup';

export function buildBackgroundJs(variant: ExtensionVariant): string {
  const webRequestBlock =
    variant === 'webrequest'
      ? `
let lastFailedToken = '';
let lastFailedAt = 0;

/**
 * Observe authenticated API requests initiated by https://pilops.com tabs via
 * Chrome's native webRequest API instead of monkey-patching window.fetch or
 * XMLHttpRequest in MAIN world. Requires both target and initiator origins in
 * manifest.json host_permissions. Only activates when autoConnect is enabled.
 */
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    let requestOrigin = details.initiator || '';
    if (!requestOrigin && details.documentUrl) {
      try {
        requestOrigin = new URL(details.documentUrl).origin;
      } catch {
        requestOrigin = '';
      }
    }

    // Only observe requests initiated by https://pilops.com (ignores this extension's own API calls).
    if (requestOrigin !== PILOPS_ORIGIN) {
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(details.url);
    } catch {
      return;
    }

    if (parsedUrl.origin !== API_BASE_URL) {
      return;
    }

    const requestHeaders = Array.isArray(details.requestHeaders) ? details.requestHeaders : [];
    const authorizationHeader = requestHeaders.find(
      (header) => header.name && header.name.toLowerCase() === 'authorization'
    );

    if (!authorizationHeader || typeof authorizationHeader.value !== 'string') {
      return;
    }

    const bearerMatch = authorizationHeader.value.trim().match(/^Bearer\\s+(\\S+)$/i);
    if (!bearerMatch) {
      return;
    }

    const candidateToken = bearerMatch[1];
    if (candidateToken.length > MAX_TOKEN_LENGTH) {
      return;
    }

    queueAuthOperation(async () => {
      await storageReady;
      const settings = await chrome.storage.local.get('autoConnect');
      if (settings.autoConnect !== true) {
        return;
      }

      const now = Date.now();
      if (candidateToken === lastFailedToken && now - lastFailedAt < 10_000) {
        return;
      }

      try {
        await validateAndStoreToken(candidateToken, true);
        lastFailedToken = '';
        lastFailedAt = 0;
      } catch (error) {
        lastFailedToken = candidateToken;
        lastFailedAt = Date.now();
        await chrome.storage.session.set({
          authError: error instanceof Error ? error.message : String(error),
        });
        await notifyConnectionChanged();
      }
    });
  },
  {
    urls: ['https://apiv2.pilops.com/*'],
  },
  ['requestHeaders', 'extraHeaders']
);
`
      : '';

  const autoConnectHandlers =
    variant === 'webrequest'
      ? `
    if (message.type === 'SET_AUTO_CONNECT' && isPopupSender) {
      return queueAuthOperation(async () => {
        const enabled = message.enabled === true;
        await chrome.storage.local.set({ autoConnect: enabled });
        lastFailedToken = '';
        lastFailedAt = 0;
        await notifyConnectionChanged();
        return { saved: true, autoConnect: enabled };
      });
    }
`
      : '';

  const clearAutoConnectSnippet =
    variant === 'webrequest'
      ? `        await chrome.storage.local.set({ autoConnect: false });
        lastFailedToken = '';
        lastFailedAt = 0;`
      : `        await chrome.storage.local.set({ autoConnect: false });`;

  const autoConnectStatusValue =
    variant === 'webrequest' ? `settings.autoConnect === true` : `false`;

  const missingTokenError =
    variant === 'webrequest'
      ? `'No token connected. Enable automatic connection and refresh Pilops, or enter a token manually in the toolbar popup.'`
      : `'No token connected. Open the extension toolbar popup and enter your Pilops Bearer token.'`;

  return `'use strict';

const API_BASE_URL = 'https://apiv2.pilops.com';
const PILOPS_ORIGIN = 'https://pilops.com';
const DEAT_COMPANY_ID = 'cmukfezophtjtk00iecgiq8n1';
const DEAT_NETWORK_URL =
  'https://firestore.googleapis.com/v1/projects/deat-network-7c4d4/databases/(default)/documents/networkState/default';
const POPUP_PAGE_URL = chrome.runtime.getURL('popup.html');
const ROUTE_CACHE_TTL_MS = 15 * 60 * 1000;
const NETWORK_CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_TOKEN_LENGTH = 32_768;
const MAX_MANIFEST_ITEMS = 20_000;

const storageReady = chrome.storage.session.setAccessLevel({
  accessLevel: 'TRUSTED_CONTEXTS',
});

let cachedRoutes = null;
let cachedRoutesTimestamp = 0;
let cachedRoutesToken = null;
let cachedNetwork = null;
let cachedNetworkTimestamp = 0;
let authOperationChain = Promise.resolve();

function queueAuthOperation(task) {
  const nextResult = authOperationChain.then(task);
  authOperationChain = nextResult.catch(() => {});
  return nextResult;
}

function clearRouteCache() {
  cachedRoutes = null;
  cachedRoutesTimestamp = 0;
  cachedRoutesToken = null;
}

/**
 * Signal content scripts to re-query TOKEN_STATUS without exposing any
 * session token or account ID outside TRUSTED_CONTEXTS session storage.
 */
async function notifyConnectionChanged() {
  try {
    await chrome.storage.local.set({ connectionStatusChangedAt: Date.now() });
  } catch {
    // Ignore transient storage errors.
  }
}

function isValidIdentifier(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
}

function unwrapFirestoreValue(val) {
  if (!val || typeof val !== 'object') {
    return null;
  }
  if ('stringValue' in val) {
    return val.stringValue;
  }
  if ('booleanValue' in val) {
    return val.booleanValue;
  }
  if ('integerValue' in val) {
    return Number(val.integerValue);
  }
  if ('doubleValue' in val) {
    return Number(val.doubleValue);
  }
  if ('nullValue' in val) {
    return null;
  }
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(unwrapFirestoreValue);
  }
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = unwrapFirestoreValue(v);
    }
    return out;
  }
  return null;
}

async function fetchDeatNetwork(forceRefresh = false) {
  if (
    !forceRefresh &&
    cachedNetwork &&
    Date.now() - cachedNetworkTimestamp < NETWORK_CACHE_TTL_MS
  ) {
    return cachedNetwork;
  }

  let response;
  try {
    response = await fetch(DEAT_NETWORK_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error('Could not reach the DEAT Global Route Network.');
  }

  if (!response.ok) {
    throw new Error(\`Failed to fetch DEAT network (HTTP \${response.status}).\`);
  }

  let doc;
  try {
    doc = await response.json();
  } catch {
    throw new Error('DEAT network returned invalid JSON.');
  }

  const payload = unwrapFirestoreValue(doc?.fields?.payload) || {};
  const updatedAt = unwrapFirestoreValue(doc?.fields?.updatedAt) || null;
  const result = {
    airports: Array.isArray(payload.airports) ? payload.airports : [],
    routes: Array.isArray(payload.routes) ? payload.routes : [],
    updatedAt,
  };

  cachedNetwork = result;
  cachedNetworkTimestamp = Date.now();
  return result;
}

function normalizeBearerToken(rawValue) {
  const cleaned = String(rawValue || '')
    .trim()
    .replace(/^Bearer\\s+/i, '');

  if (!cleaned || cleaned.length > MAX_TOKEN_LENGTH || /\\s/.test(cleaned)) {
    throw new Error('Invalid token format.');
  }

  return cleaned;
}

async function sendPilopsRequest(path, token, requestBody) {
  const isWriteRequest = requestBody !== undefined;
  const headers = {
    Authorization: \`Bearer \${token}\`,
    Accept: 'application/json',
  };

  const fetchOptions = {
    method: isWriteRequest ? 'POST' : 'GET',
    headers,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };

  if (isWriteRequest) {
    headers['Content-Type'] = 'application/json';
    fetchOptions.body = JSON.stringify(requestBody);
  }

  let response;
  try {
    response = await fetch(\`\${API_BASE_URL}\${path}\`, fetchOptions);
  } catch {
    throw new Error(
      isWriteRequest
        ? 'Booking response unavailable. Verify the live manifest before retrying.'
        : 'Network request failed or timed out.'
    );
  }

  if (!response.ok) {
    let hint = '.';
    if (response.status === 429) {
      hint = ': rate limited; wait before retrying.';
    } else if (response.status === 401 || response.status === 403) {
      hint = ': refresh Pilops login or update your token.';
    }
    throw new Error(\`Pilops HTTP \${response.status}\${hint}\`);
  }

  let parsedData;
  try {
    parsedData = await response.json();
  } catch {
    throw new Error('Pilops returned non-JSON data.');
  }

  if (Array.isArray(parsedData?.errors) && parsedData.errors.length > 0) {
    throw new Error('Pilops reported an API error.');
  }

  return parsedData;
}

function assertDeatFlight(flight, expectedFlightId) {
  if (!flight || !isValidIdentifier(flight.id)) {
    throw new Error('No active flight found in Pilops.');
  }

  if (
    flight.companyId !== DEAT_COMPANY_ID ||
    (flight.aircraft && flight.aircraft.companyId !== DEAT_COMPANY_ID) ||
    (flight.company && flight.company.id !== DEAT_COMPANY_ID) ||
    !flight.company
  ) {
    const error = new Error('DEAT Loader only works for DEAT Airlines aircraft.');
    error.code = 'NON_DEAT_AIRCRAFT';
    error.details = {
      registration: String(flight.aircraft?.registration || '').trim().toUpperCase(),
      companyName: String(flight.company?.name || '').trim(),
    };
    throw error;
  }

  if (!isValidIdentifier(flight.aircraftId) || flight.aircraft?.id !== flight.aircraftId) {
    throw new Error('DEAT Airlines only: cannot verify the current flight and aircraft.');
  }

  if (expectedFlightId !== undefined && flight.id !== expectedFlightId) {
    throw new Error('Current flight changed. Calculate a fresh preview.');
  }

  if (flight.startedAt || flight.finishedAt) {
    throw new Error('Flight already started or finished.');
  }

  return flight;
}

async function fetchCurrentDeatFlight(token, expectedFlightId) {
  const flight = await sendPilopsRequest('/flight/current', token);
  return assertDeatFlight(flight, expectedFlightId);
}

async function validateAndStoreToken(rawValue, isAutomatic) {
  const token = normalizeBearerToken(rawValue);
  const existing = await chrome.storage.session.get(['token', 'accountId']);

  if (existing.token === token) {
    return { saved: true };
  }

  const userProfile = await sendPilopsRequest('/user', token);
  const accountId =
    userProfile?.id ??
    userProfile?.user?.id ??
    userProfile?.data?.id ??
    userProfile?.data?.user?.id;

  if (typeof accountId !== 'string' || !accountId) {
    throw new Error('Cannot identify the account in /user. Existing token was not changed.');
  }

  if (existing.accountId && existing.accountId !== accountId) {
    throw new Error(
      'Different Pilops account detected. Forget the saved connection before switching accounts.'
    );
  }

  await chrome.storage.session.set({
    token,
    accountId,
    tokenSource: isAutomatic ? 'automatic' : 'manual',
    tokenValidatedAt: Date.now(),
    authError: '',
  });

  clearRouteCache();
  await notifyConnectionChanged();
  return { saved: true };
}

async function fetchCompanyRoutes(token, forceRefresh = false) {
  const cacheStillFresh =
    !forceRefresh &&
    cachedRoutes &&
    cachedRoutesToken === token &&
    Date.now() - cachedRoutesTimestamp < ROUTE_CACHE_TTL_MS;

  if (cacheStillFresh) {
    return cachedRoutes;
  }

  const responseData = await sendPilopsRequest(\`/route/list?companyId=\${DEAT_COMPANY_ID}\`, token);
  if (!Array.isArray(responseData)) {
    throw new Error('Unexpected company route-list response.');
  }

  const activeRoutes = responseData.filter(
    (route) =>
      route?.status === 'ACTIVE' &&
      route.companyId === DEAT_COMPANY_ID &&
      isValidIdentifier(route.id) &&
      /^[A-Z]{4}$/.test(route.origin?.locationIcao || '') &&
      /^[A-Z]{4}$/.test(route.destination?.locationIcao || '')
  );

  cachedRoutes = activeRoutes;
  cachedRoutesToken = token;
  cachedRoutesTimestamp = Date.now();
  return activeRoutes;
}

async function isPermittedReadEndpoint(path, token) {
  if (typeof path !== 'string' || !path.startsWith('/')) {
    return false;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(\`\${API_BASE_URL}\${path}\`);
  } catch {
    return false;
  }

  if (parsedUrl.origin !== API_BASE_URL || parsedUrl.hash) {
    return false;
  }

  if (parsedUrl.pathname === '/flight/current') {
    return parsedUrl.search === '';
  }

  const airportMatch = parsedUrl.pathname.match(/^\\/goods\\/([A-Z]{4})$/);
  if (!airportMatch) {
    return false;
  }

  const requiredParams = ['flightId', 'page', 'limit', 'routeId'];
  const actualKeys = [...parsedUrl.searchParams.keys()];

  if (
    actualKeys.length !== requiredParams.length ||
    requiredParams.some((key) => parsedUrl.searchParams.getAll(key).length !== 1) ||
    actualKeys.some((key) => !requiredParams.includes(key))
  ) {
    return false;
  }

  const flightId = parsedUrl.searchParams.get('flightId');
  const routeId = parsedUrl.searchParams.get('routeId');
  const page = parsedUrl.searchParams.get('page');
  const limit = parsedUrl.searchParams.get('limit');

  if (
    !isValidIdentifier(flightId) ||
    !isValidIdentifier(routeId) ||
    !/^[1-9]\\d*$/.test(page || '') ||
    Number(page) > 500 ||
    limit !== '20'
  ) {
    return false;
  }

  const routes = await fetchCompanyRoutes(token);
  const matchedRoute = routes.find((route) => route.id === routeId);
  if (!matchedRoute) {
    return false;
  }

  const flight = await fetchCurrentDeatFlight(token, flightId);
  return (
    flight?.id === flightId &&
    flight.from === airportMatch[1] &&
    !flight.startedAt &&
    !flight.finishedAt
  );
}

function isValidSyncPayload(body) {
  if (!body || typeof body !== 'object') {
    return false;
  }

  const sortedKeys = Object.keys(body).sort().join(',');
  if (sortedKeys !== 'flightId,goods') {
    return false;
  }

  if (!isValidIdentifier(body.flightId) || !Array.isArray(body.goods)) {
    return false;
  }

  if (body.goods.length > MAX_MANIFEST_ITEMS) {
    return false;
  }

  if (body.goods.some((id) => !isValidIdentifier(id))) {
    return false;
  }

  return new Set(body.goods).size === body.goods.length;
}
${webRequestBlock}
async function handleRuntimeMessage(message, sender) {
  await storageReady;

  if (!message || typeof message !== 'object') {
    throw new Error('Invalid message.');
  }

  const isPopupSender = sender.id === chrome.runtime.id && sender.url === POPUP_PAGE_URL;
  let isPilopsTabSender = false;

  if (sender.id === chrome.runtime.id && sender.tab && sender.url) {
    try {
      isPilopsTabSender = new URL(sender.url).origin === PILOPS_ORIGIN;
    } catch {
      isPilopsTabSender = false;
    }
  }

  if (!isPopupSender && !isPilopsTabSender) {
    throw new Error('Untrusted message source.');
  }

  if (message.type === 'DEAT_NETWORK' && isPilopsTabSender) {
    return fetchDeatNetwork(message.force === true);
  }

  if (message.type === 'TOKEN_STATUS') {
    const sessionState = await chrome.storage.session.get([
      'token',
      'tokenSource',
      'tokenValidatedAt',
      'authError',
    ]);
    const settings = await chrome.storage.local.get('autoConnect');

    return {
      configured: Boolean(sessionState.token),
      source: sessionState.tokenSource || null,
      validatedAt: sessionState.tokenValidatedAt || null,
      autoConnect: ${autoConnectStatusValue},
      supportsAutoConnect: ${variant === 'webrequest' ? 'true' : 'false'},
      error: sessionState.authError || '',
    };
  }
${autoConnectHandlers}
  if (message.type === 'SAVE_TOKEN' && isPopupSender) {
    return queueAuthOperation(() => validateAndStoreToken(message.token, false));
  }

  if (message.type === 'CLEAR_TOKEN' && isPopupSender) {
    return queueAuthOperation(async () => {
${clearAutoConnectSnippet}
      await chrome.storage.session.remove([
        'token',
        'accountId',
        'tokenSource',
        'tokenValidatedAt',
        'authError',
      ]);
      clearRouteCache();
      await notifyConnectionChanged();
      return { cleared: true };
    });
  }

  const { token } = await chrome.storage.session.get('token');
  if (!token) {
    throw new Error(${missingTokenError});
  }

  if (message.type === 'ROUTES' && isPilopsTabSender) {
    await fetchCurrentDeatFlight(token);
    return fetchCompanyRoutes(token, message.force === true);
  }

  if (message.type !== 'API' || !isPilopsTabSender) {
    throw new Error('Unsupported operation.');
  }

  const isWriteOperation = message.method === 'POST';

  if (isWriteOperation) {
    if (message.path !== '/goods/flight/sync' || !isValidSyncPayload(message.body)) {
      throw new Error('Invalid manifest request.');
    }
    await fetchCurrentDeatFlight(token, message.body.flightId);
    return sendPilopsRequest(message.path, token, message.body);
  }

  if (message.method !== 'GET' || !(await isPermittedReadEndpoint(message.path, token))) {
    throw new Error('Request is outside the permitted endpoints.');
  }

  if (message.path === '/flight/current') {
    return fetchCurrentDeatFlight(token);
  }

  return sendPilopsRequest(message.path, token);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleRuntimeMessage(message, sender).then(
    (data) => sendResponse({ ok: true, data }),
    (error) =>
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
        details:
          error && typeof error === 'object' && 'details' in error ? error.details : undefined,
      })
  );
  return true;
});
`;
}

export function buildModelJs(): string {
  return `'use strict';

/**
 * Flight manifest validation and cargo/passenger load selection model.
 * Preserves the multi-pass greedy heuristic plus exact seat-only dynamic
 * programming candidate for DEAT Loader.
 */
globalThis.HopModel = (() => {
  const FLOAT_TOLERANCE = 1e-7;
  const SEAT_PENALTIES = [0, 0.25, 0.5, 1, 2, 4];
  const WEIGHT_EXPONENTS = [0, 0.5, 1, 1.5];

  function validateNonNegativeNumber(value, label) {
    const parsed = Number(value);
    if (value == null || !Number.isFinite(parsed) || parsed < 0) {
      throw new Error(\`Invalid \${label}\`);
    }
    return parsed;
  }

  function normalizeContract(rawContract) {
    if (!rawContract.id || !['CARGO', 'PASSENGER'].includes(rawContract.type)) {
      throw new Error('Unsupported contract data.');
    }

    const weight = validateNonNegativeNumber(rawContract.weight, 'weight');
    const price = validateNonNegativeNumber(rawContract.price, 'price');
    const seats =
      rawContract.type === 'PASSENGER'
        ? validateNonNegativeNumber(rawContract.quantity, 'passenger quantity')
        : 0;

    if (
      weight <= 0 ||
      !Number.isInteger(seats) ||
      (rawContract.type === 'PASSENGER' && seats <= 0)
    ) {
      throw new Error('Invalid contract weight/seats.');
    }

    return {
      ...rawContract,
      weight,
      price,
      seats,
    };
  }

  function buildFlightState(flightResponse) {
    if (
      !flightResponse?.id ||
      !Array.isArray(flightResponse.goods) ||
      !flightResponse.aircraft?.type
    ) {
      throw new Error('Unexpected current-flight response.');
    }

    if (flightResponse.startedAt || flightResponse.finishedAt) {
      throw new Error('Flight already started or finished.');
    }

    const loaded = flightResponse.goods.map(normalizeContract);
    const uniqueLoadedIds = new Set(loaded.map((item) => item.id));
    if (uniqueLoadedIds.size !== loaded.length) {
      throw new Error('Duplicate loaded contract IDs.');
    }

    const seatLimit = validateNonNegativeNumber(
      flightResponse.aircraft.type.pax ?? flightResponse.aircraft.type.seats,
      'seat limit'
    );
    if (!Number.isInteger(seatLimit) || seatLimit > 2000) {
      throw new Error('Unexpected aircraft seat limit.');
    }

    return {
      flight: flightResponse,
      loaded,
      fuel: validateNonNegativeNumber(flightResponse.aircraft.fuel, 'fuel'),
      capacity: validateNonNegativeNumber(flightResponse.aircraft.type.cargo, 'capacity'),
      seatLimit,
      weight: loaded.reduce((sum, item) => sum + item.weight, 0),
      seats: loaded.reduce((sum, item) => sum + item.seats, 0),
    };
  }

  function computeStateSignature(flightState) {
    const sortedGoods = flightState.loaded
      .map((item) => [
        item.id,
        item.weight,
        item.seats,
        item.price,
        item.destination,
        item.condition,
        item.expirationDate,
      ])
      .sort((left, right) => left[0].localeCompare(right[0]));

    return JSON.stringify({
      id: flightState.flight.id,
      aircraft: flightState.flight.aircraftId,
      from: flightState.flight.from,
      to: flightState.flight.to,
      fuel: flightState.fuel,
      capacity: flightState.capacity,
      seats: flightState.seatLimit,
      goods: sortedGoods,
    });
  }

  function selectOptimalAdditions(candidates, weightLimit, seatLimit) {
    let bestSelection = [];
    let bestRevenue = -1;

    const totalRevenue = (items) => items.reduce((sum, item) => sum + item.price, 0);
    const considerCandidate = (items) => {
      const revenue = totalRevenue(items);
      if (revenue > bestRevenue) {
        bestSelection = items;
        bestRevenue = revenue;
      }
    };

    const passengerContracts = candidates.filter((item) => item.seats > 0);
    const totalPassengerRevenue = passengerContracts.reduce((sum, item) => sum + item.price, 0);
    const totalPassengerSeats = passengerContracts.reduce((sum, item) => sum + item.seats, 0) || 1;
    const averageSeatValue = totalPassengerRevenue / totalPassengerSeats;

    // Multi-pass greedy heuristic across seat-penalty and weight-exponent sweeps.
    for (const penalty of SEAT_PENALTIES) {
      for (const exponent of WEIGHT_EXPONENTS) {
        const scoreContract = (item) =>
          (item.price - penalty * averageSeatValue * item.seats) / Math.pow(item.weight, exponent);

        const rankedCandidates = [...candidates].sort(
          (a, b) => scoreContract(b) - scoreContract(a) || b.price - a.price || a.id.localeCompare(b.id)
        );

        let usedWeight = 0;
        let usedSeats = 0;
        const picked = [];

        for (const item of rankedCandidates) {
          if (
            usedWeight + item.weight <= weightLimit + FLOAT_TOLERANCE &&
            usedSeats + item.seats <= seatLimit
          ) {
            picked.push(item);
            usedWeight += item.weight;
            usedSeats += item.seats;
          }
        }

        considerCandidate(picked);
      }
    }

    // Exact seat-only passenger dynamic programming pass, topped up greedily with cargo.
    const dpTable = Array(seatLimit + 1).fill(null);
    dpTable[0] = { price: 0, items: [] };

    for (const paxContract of passengerContracts) {
      for (let seats = seatLimit; seats >= paxContract.seats; seats--) {
        const previous = dpTable[seats - paxContract.seats];
        if (
          previous &&
          (!dpTable[seats] || previous.price + paxContract.price > dpTable[seats].price)
        ) {
          dpTable[seats] = {
            price: previous.price + paxContract.price,
            items: [...previous.items, paxContract],
          };
        }
      }
    }

    const cargoByYield = candidates
      .filter((item) => item.seats === 0)
      .sort((a, b) => b.price / b.weight - a.price / a.weight);

    for (const entry of dpTable) {
      if (!entry) {
        continue;
      }

      let usedWeight = entry.items.reduce((sum, item) => sum + item.weight, 0);
      if (usedWeight > weightLimit + FLOAT_TOLERANCE) {
        continue;
      }

      const combined = [...entry.items];
      for (const cargoItem of cargoByYield) {
        if (usedWeight + cargoItem.weight <= weightLimit + FLOAT_TOLERANCE) {
          combined.push(cargoItem);
          usedWeight += cargoItem.weight;
        }
      }

      considerCandidate(combined);
    }

    return bestSelection;
  }

  return {
    number: validateNonNegativeNumber,
    contract: normalizeContract,
    state: buildFlightState,
    signature: computeStateSignature,
    choose: selectOptimalAdditions,
  };
})();
`;
}
