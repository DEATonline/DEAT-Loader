export type ExtensionVariant = 'webrequest' | 'manual-only';

export function buildManifestJson(variant: ExtensionVariant): string {
  const manifest = {
    manifest_version: 3,
    name: 'DEAT Loader',
    version: '1.7.1',
    description:
      variant === 'webrequest'
        ? 'Flight-loading preview and manifest approval assistant for DEAT Airlines on Pilops.'
        : 'Flight-loading preview and manifest approval assistant for DEAT Airlines on Pilops (manual token mode).',
    minimum_chrome_version: '112',
    icons: {
      '16': 'icon-16.png',
      '32': 'icon-32.png',
      '48': 'icon-48.png',
      '128': 'icon-128.png',
    },
    permissions: variant === 'webrequest' ? ['storage', 'webRequest'] : ['storage'],
    host_permissions:
      variant === 'webrequest'
        ? [
            'https://apiv2.pilops.com/*',
            'https://pilops.com/*',
            'https://firestore.googleapis.com/*',
          ]
        : ['https://apiv2.pilops.com/*', 'https://firestore.googleapis.com/*'],
    background: {
      service_worker: 'background.js',
    },
    action: {
      default_popup: 'popup.html',
      default_title: 'DEAT Loader',
      default_icon: {
        '16': 'icon-16.png',
        '32': 'icon-32.png',
        '48': 'icon-48.png',
        '128': 'icon-128.png',
      },
    },
    web_accessible_resources: [
      {
        resources: ['deat-logo.png'],
        matches: ['https://pilops.com/*'],
      },
    ],
    content_scripts: [
      {
        matches: ['https://pilops.com/*'],
        js: ['model.js', 'content.js'],
        run_at: 'document_idle',
      },
    ],
  };

  return JSON.stringify(manifest, null, 2) + '\n';
}

export function buildPopupHtml(variant: ExtensionVariant): string {
  const autoSection =
    variant === 'webrequest'
      ? `
    <label class="toggle-row">
      <input id="autoConnectToggle" type="checkbox" />
      <span>Automatically connect to my Pilops session</span>
    </label>
    <p id="autoGuide" class="guide-box">
      Step 1: Check the box above to connect automatically without copying tokens.
    </p>`
      : `
    <p class="hint">
      Manual-only build: no automatic session or network header inspection is enabled.
      Paste your own Pilops Bearer token below to connect.
    </p>`;

  const manualTokenMarkup =
    variant === 'webrequest'
      ? `
    <details class="manual-section">
      <summary>Manual token fallback</summary>
      <label class="field-label" for="tokenInput">Bearer token</label>
      <textarea
        id="tokenInput"
        spellcheck="false"
        autocomplete="off"
        placeholder="Paste your Pilops Bearer token"
      ></textarea>
      <button id="saveButton" type="button" class="primary">Validate and save</button>
    </details>`
      : `
    <div class="manual-section">
      <label class="field-label" for="tokenInput">Bearer token</label>
      <textarea
        id="tokenInput"
        spellcheck="false"
        autocomplete="off"
        placeholder="Paste your Pilops Bearer token"
      ></textarea>
      <button id="saveButton" type="button" class="primary">Validate and save</button>
    </div>`;

  const footerNote =
    variant === 'webrequest'
      ? 'Forget also disables automatic connection. Credentials stay in extension session storage and clear when Chrome restarts. Loading still requires explicit approval.'
      : 'Credentials stay in extension session storage and clear when Chrome restarts. Loading still requires explicit approval.';

  const deatLogoSvg =
    '<svg viewBox="79 69 842 842" xmlns="http://www.w3.org/2000/svg" fill-rule="evenodd" clip-rule="evenodd" stroke-linejoin="round" stroke-miterlimit="2" aria-hidden="true"><g transform="matrix(2.97583,0,0,2.97583,-5115.365611,-3020.285891)"><g transform="matrix(1.368509,0,0,1.368509,-729.551774,-435.019899)"><path d="M1820.807,1087.736C1820.733,1087.624 1820.593,1087.577 1820.467,1087.622C1820.341,1087.666 1820.261,1087.791 1820.274,1087.924C1821.434,1096.22 1830.806,1145.864 1894.183,1204.553C1913.813,1222.731 1885.395,1260.71 1876.718,1271.367C1876.565,1271.551 1876.571,1271.821 1876.734,1271.997C1876.897,1272.174 1877.165,1272.202 1877.361,1272.063C1895.583,1259.174 1990.444,1192.075 2003.464,1182.866C2003.64,1182.741 2003.708,1182.514 2003.631,1182.313C2003.553,1182.112 2003.349,1181.99 2003.136,1182.016C1988.483,1183.409 1888.082,1188.926 1820.807,1087.736Z" fill="#ffffff"/></g><g transform="matrix(0.954265,0,0,0.954265,113.219774,76.839657)"><path d="M1866.646,1084.6C1917.904,1084.6 1959.519,1126.215 1959.519,1177.474C1959.519,1228.732 1917.904,1270.347 1866.646,1270.347C1815.387,1270.347 1773.772,1228.732 1773.772,1177.474C1773.772,1126.215 1815.387,1084.6 1866.646,1084.6ZM1866.646,1103.659C1825.906,1103.659 1792.831,1136.734 1792.831,1177.474C1792.831,1218.213 1825.906,1251.288 1866.646,1251.288C1907.385,1251.288 1940.46,1218.213 1940.46,1177.474C1940.46,1136.734 1907.385,1103.659 1866.646,1103.659Z" fill="#ffffff"/></g></g></svg>';

  const headerArcsSvg =
    '<svg class="header-arcs" viewBox="0 0 368 68" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M-10 60 Q 110 -4 230 38 T 382 14" stroke="#ffffff" stroke-width="1.4" stroke-dasharray="4 5" stroke-linecap="round"/><path d="M40 68 Q 170 20 318 58" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="3 6" stroke-linecap="round"/><circle cx="230" cy="38" r="2.2" fill="#ffffff"/></svg>';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DEAT Loader</title>
    <style>
      :root {
        --canvas: #0a0e16;
        --surface: #141b28;
        --inset: rgba(255, 255, 255, 0.045);
        --inset-strong: rgba(255, 255, 255, 0.07);
        --inset-hover: rgba(255, 255, 255, 0.09);
        --border-outer: rgba(255, 255, 255, 0.12);
        --border-inner: rgba(255, 255, 255, 0.08);
        --ink: #f1f5f9;
        --ink-secondary: #cbd5e1;
        --ink-muted: #94a3b8;
        --deat-red: #ee1c25;
        --deat-red-hover: #d8161f;
        --deat-red-ring: rgba(238, 28, 37, 0.18);
        --red-cta-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.50);
        --ok-bg: rgba(34, 197, 94, 0.12);
        --ok-border: rgba(34, 197, 94, 0.36);
        --ready-bg: rgba(245, 158, 11, 0.12);
        --ready-border: rgba(245, 158, 11, 0.35);
        --spring: cubic-bezier(0.16, 1, 0.3, 1);
        --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
        --font-tech: "Barlow", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
        color-scheme: dark;
      }

      :root[data-theme="light"] {
        --canvas: #eef2f7;
        --surface: #ffffff;
        --inset: rgba(0, 0, 0, 0.03);
        --inset-strong: rgba(0, 0, 0, 0.045);
        --inset-hover: rgba(0, 0, 0, 0.065);
        --border-outer: rgba(15, 23, 42, 0.10);
        --border-inner: rgba(0, 0, 0, 0.06);
        --ink: #12161f;
        --ink-secondary: #47505e;
        --ink-muted: #6e7785;
        --deat-red: #ee1c25;
        --deat-red-hover: #d8161f;
        --deat-red-ring: rgba(238, 28, 37, 0.12);
        --red-cta-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.50);
        --ok-bg: rgba(21, 128, 61, 0.08);
        --ok-border: rgba(21, 128, 61, 0.28);
        --ready-bg: rgba(245, 158, 11, 0.12);
        --ready-border: rgba(245, 158, 11, 0.35);
        color-scheme: light;
      }

      * {
        box-sizing: border-box;
      }

      body {
        width: 368px;
        margin: 0;
        padding: 0;
        background-color: var(--surface);
        color: var(--ink);
        font-family: var(--font-sans);
        font-size: 13px;
        line-height: 1.45;
        -webkit-font-smoothing: antialiased;
      }

      .popup-header {
        position: relative;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 14px 16px;
        background-color: var(--deat-red);
        color: #ffffff;
      }

      .header-arcs {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        opacity: 0.20;
      }

      .brand-lockup {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .brand-emblem {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.16);
        border: 1px solid rgba(255, 255, 255, 0.22);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }

      .brand-emblem svg {
        width: 20px;
        height: 20px;
        display: block;
      }

      h1 {
        margin: 0;
        font-size: 18px;
        font-weight: 700;
        font-style: normal;
        letter-spacing: -0.02em;
        line-height: 1.15;
        color: #ffffff;
      }

      h1 em {
        font-style: italic;
        font-weight: 800;
      }

      .icon-btn {
        position: relative;
        z-index: 1;
        width: 32px;
        height: 32px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 1px solid rgba(255, 255, 255, 0.20);
        border-radius: 9999px;
        background-color: rgba(255, 255, 255, 0.18);
        color: #ffffff;
        cursor: pointer;
        transition: background-color 180ms var(--spring), transform 140ms var(--spring);
      }

      .icon-btn:hover:not(:disabled) {
        background-color: rgba(255, 255, 255, 0.28);
      }

      .icon-btn:active:not(:disabled) {
        transform: scale(0.95);
      }

      .icon-btn:focus-visible {
        outline: 2px solid #ffffff;
        outline-offset: 2px;
      }

      .icon-btn svg {
        width: 15px;
        height: 15px;
      }

      .popup-body {
        padding: 14px 16px 16px;
      }

      .toggle-row {
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 0 0 10px;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid var(--border-inner);
        background-color: var(--inset);
        cursor: pointer;
        font-weight: 600;
        color: var(--ink);
        transition: background-color 160ms var(--spring);
      }

      .toggle-row:hover {
        background-color: var(--inset-hover);
      }

      .toggle-row input {
        width: 16px;
        height: 16px;
        accent-color: var(--deat-red);
        flex-shrink: 0;
      }

      .hint {
        margin: 0 0 12px;
        color: var(--ink-muted);
        font-size: 12px;
      }

      .guide-box {
        margin: 0 0 12px;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid var(--border-inner);
        background-color: var(--inset);
        color: var(--ink-secondary);
        font-size: 12px;
        line-height: 1.45;
      }

      .guide-box[data-state="ready"] {
        border-color: var(--ready-border);
        background-color: var(--ready-bg);
        color: var(--ink);
      }

      .guide-box[data-state="connected"] {
        border-color: var(--ok-border);
        background-color: var(--ok-bg);
        color: var(--ink);
      }

      code {
        font-family: var(--font-tech);
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        color: var(--ink-secondary);
      }

      #statusBox {
        white-space: pre-wrap;
        background-color: var(--inset);
        border: 1px solid var(--border-inner);
        border-radius: 16px;
        padding: 11px 13px;
        margin-bottom: 12px;
        font-family: var(--font-tech);
        font-variant-numeric: tabular-nums;
        font-size: 12.5px;
        line-height: 1.45;
        color: var(--ink-secondary);
      }

      .manual-section {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: 16px;
        border: 1px solid var(--border-inner);
        background-color: var(--inset);
      }

      summary {
        cursor: pointer;
        font-weight: 600;
        font-size: 12.5px;
        color: var(--ink);
      }

      .field-label {
        display: block;
        margin: 10px 0 5px;
        font-size: 11px;
        font-weight: 600;
        color: var(--ink-muted);
      }

      textarea {
        width: 100%;
        height: 74px;
        padding: 9px 11px;
        border: 1.5px solid transparent;
        border-radius: 12px;
        background-color: var(--inset-strong);
        color: var(--ink);
        font-family: var(--font-tech);
        font-variant-numeric: tabular-nums;
        font-size: 12px;
        resize: vertical;
        transition: border-color 160ms var(--spring), background-color 160ms var(--spring), box-shadow 160ms var(--spring);
      }

      textarea:hover {
        background-color: var(--inset-hover);
      }

      textarea:focus-visible {
        outline: none;
        border-color: var(--deat-red);
        box-shadow: 0 0 0 3px var(--deat-red-ring);
      }

      .button-row {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        margin-top: 8px;
      }

      button {
        padding: 9px 12px;
        border: 1px solid var(--border-outer);
        border-radius: 12px;
        background-color: var(--inset-strong);
        color: var(--ink);
        font: inherit;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 160ms var(--spring), transform 140ms var(--spring), box-shadow 160ms var(--spring);
      }

      button:hover:not(:disabled) {
        background-color: var(--inset-hover);
      }

      button:active:not(:disabled) {
        transform: scale(0.98);
      }

      button:focus-visible {
        outline: 2px solid var(--deat-red);
        outline-offset: 2px;
      }

      button:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      button.primary {
        width: 100%;
        height: 38px;
        margin-top: 8px;
        background-color: var(--deat-red);
        border-color: var(--deat-red);
        color: #ffffff;
        font-weight: 700;
        box-shadow: var(--red-cta-shadow);
      }

      button.primary:hover:not(:disabled) {
        background-color: var(--deat-red-hover);
        border-color: var(--deat-red-hover);
      }

      .footer-note {
        margin: 12px 0 0;
        padding-top: 10px;
        border-top: 1px solid var(--border-inner);
        color: var(--ink-muted);
        font-size: 11px;
        line-height: 1.45;
      }

      @media (prefers-reduced-motion: reduce) {
        *,
        *::before,
        *::after {
          transition-duration: 0.01ms !important;
        }
      }
    </style>
  </head>
  <body>
    <header class="popup-header">
      ${headerArcsSvg}
      <div class="brand-lockup">
        <span class="brand-emblem" aria-hidden="true">${deatLogoSvg}</span>
        <h1><em>DEAT</em> Loader</h1>
      </div>
      <button id="themeToggle" class="icon-btn" type="button" title="Switch to light theme" aria-label="Switch light/dark theme"></button>
    </header>
    <main class="popup-body">
${autoSection}
      <div id="statusBox" role="status" aria-live="polite">Checking connection...</div>
${manualTokenMarkup}
      <div class="button-row">
        <button id="clearButton" type="button">Forget connection</button>
        <button id="refreshButton" type="button">Refresh status</button>
      </div>

      <p class="footer-note">${footerNote}</p>
    </main>
    <script src="popup.js"></script>
  </body>
</html>
`;
}

export function buildPopupJs(variant: ExtensionVariant): string {
  const autoConnectInit =
    variant === 'webrequest'
      ? `
  if (autoConnectToggle) {
    autoConnectToggle.checked = Boolean(status.autoConnect);
  }
  if (autoGuide) {
    if (status.configured) {
      autoGuide.dataset.state = 'connected';
      autoGuide.textContent =
        '✓ Connected! Return to your Pilops active flight tab and click DEAT Loader.';
    } else if (status.autoConnect) {
      autoGuide.dataset.state = 'ready';
      autoGuide.textContent =
        '✓ Step 1 done! Now refresh your logged-in Pilops tab (F5) to finish connecting.';
    } else {
      autoGuide.dataset.state = 'idle';
      autoGuide.textContent =
        'Step 1: Check the box above, then refresh your Pilops tab to connect automatically.';
    }
  }`
      : '';

  const autoConnectStatusLine =
    variant === 'webrequest'
      ? `
  lines.push(
    status.autoConnect
      ? 'Automatic connection enabled. Open or refresh Pilops to connect automatically.'
      : 'Automatic connection disabled.'
  );`
      : `
  lines.push('Manual token mode active (no automatic header observation).');`;

  const autoConnectHandler =
    variant === 'webrequest'
      ? `
if (autoConnectToggle) {
  autoConnectToggle.addEventListener('change', () => {
    runPopupAction(() =>
      sendExtensionMessage({
        type: 'SET_AUTO_CONNECT',
        enabled: autoConnectToggle.checked,
      })
    );
  });
}
`
      : '';

  return `'use strict';

const statusBox = document.getElementById('statusBox');
const tokenInput = document.getElementById('tokenInput');
const saveButton = document.getElementById('saveButton');
const clearButton = document.getElementById('clearButton');
const refreshButton = document.getElementById('refreshButton');
const autoConnectToggle = document.getElementById('autoConnectToggle');
const autoGuide = document.getElementById('autoGuide');
const themeToggle = document.getElementById('themeToggle');

const SUN_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
const MOON_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

let currentTheme = 'dark';

function applyPopupTheme(nextTheme, persistPreference = false) {
  currentTheme = nextTheme === 'light' ? 'light' : 'dark';
  if (currentTheme === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
    if (themeToggle) {
      themeToggle.innerHTML = MOON_ICON_SVG;
      themeToggle.title = 'Switch to dark theme';
    }
  } else {
    document.documentElement.removeAttribute('data-theme');
    if (themeToggle) {
      themeToggle.innerHTML = SUN_ICON_SVG;
      themeToggle.title = 'Switch to light theme';
    }
  }
  if (persistPreference) {
    chrome.storage.local.set({ panelTheme: currentTheme }).catch(() => {});
  }
}

if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    applyPopupTheme(currentTheme === 'dark' ? 'light' : 'dark', true);
  });
}

applyPopupTheme('dark', false);
chrome.storage.local
  .get('panelTheme')
  .then((stored) => {
    if (stored.panelTheme === 'light' || stored.panelTheme === 'dark') {
      applyPopupTheme(stored.panelTheme, false);
    }
  })
  .catch(() => {});

async function sendExtensionMessage(payload) {
  const response = await chrome.runtime.sendMessage(payload);
  if (!response || !response.ok) {
    throw new Error(response?.error || 'Extension service worker is unavailable.');
  }
  return response.data;
}

async function refreshConnectionStatus() {
  const status = await sendExtensionMessage({ type: 'TOKEN_STATUS' });
${autoConnectInit}

  const lines = [
    status.configured
      ? \`Connected to Pilops (\${status.source || 'session'}).\`
      : 'Not connected yet.',
  ];

  if (status.validatedAt) {
    lines.push(\`Last checked: \${new Date(status.validatedAt).toLocaleString()}\`);
  }
${autoConnectStatusLine}

  if (status.error) {
    lines.push(\`Last error: \${status.error}\`);
  }

  statusBox.textContent = lines.join('\\n');
}

async function runPopupAction(actionFn) {
  try {
    await actionFn();
    await refreshConnectionStatus();
  } catch (error) {
    statusBox.textContent = error instanceof Error ? error.message : String(error);
  }
}
${autoConnectHandler}
saveButton.addEventListener('click', () => {
  runPopupAction(async () => {
    await sendExtensionMessage({
      type: 'SAVE_TOKEN',
      token: tokenInput.value,
    });
    tokenInput.value = '';
  });
});

clearButton.addEventListener('click', () => {
  runPopupAction(async () => {
    await sendExtensionMessage({ type: 'CLEAR_TOKEN' });
    tokenInput.value = '';
  });
});

refreshButton.addEventListener('click', () => {
  runPopupAction(async () => {});
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.panelTheme) {
    applyPopupTheme(changes.panelTheme.newValue, false);
  }
  if (areaName === 'session' || areaName === 'local') {
    refreshConnectionStatus().catch(() => {});
  }
});

refreshConnectionStatus().catch((error) => {
  statusBox.textContent = error instanceof Error ? error.message : String(error);
});
`;
}

export function buildReadmeTxt(variant: ExtensionVariant): string {
  const authOverview =
    variant === 'webrequest'
      ? `AUTHENTICATION / PRIVACY
- Standard Build uses Chrome's declared Manifest V3 chrome.webRequest.onBeforeSendHeaders API
  strictly filtered to requests from https://pilops.com to https://apiv2.pilops.com/*
  (with both origins declared in host_permissions as required by Chrome).
- No MAIN-world script injection, no window.fetch/XMLHttpRequest monkey-patching, and no
  window.postMessage token forwarding are used.
- Automatic connection is opt-in and can be disabled anytime in the popup; clicking
  "Forget connection" clears the token AND disables automatic connection.
- You may also paste your Bearer token manually in the extension popup.
- Tokens remain in chrome.storage.session (TRUSTED_CONTEXTS only) and are attached exclusively
  to requests sent to https://apiv2.pilops.com. Session storage clears when Chrome closes.`
      : `AUTHENTICATION / PRIVACY
- Manual-Only Build has ZERO network header observation and does not request the webRequest permission.
- Paste your Pilops Bearer token directly into the extension toolbar popup and click "Validate and save".
- Tokens remain in chrome.storage.session (TRUSTED_CONTEXTS only) and are attached exclusively
  to requests sent to https://apiv2.pilops.com. Session storage clears when Chrome closes.`;

  return `DEAT LOADER 1.7.1 - LOCAL CHROME EXTENSION

INSTALL
1. Extract this ZIP into a clean folder on your computer.
   If upgrading from an older version, delete the old folder first so legacy files
   (auth-observer.js, auth-bridge.js, routes.js) are completely removed.
2. In Chrome, open chrome://extensions
3. Turn on Developer mode.
4. Click "Load unpacked" and select the folder containing manifest.json.
5. Pin DEAT Loader from Chrome's Extensions toolbar menu.
6. Click the extension toolbar icon to connect your Pilops session
   (${variant === 'webrequest' ? 'enable Automatic connection and refresh Pilops, or paste a manual Bearer token' : 'paste your Bearer token and click Validate and save'}).
7. Open or refresh your logged-in Pilops active flight page.
8. Click "DEAT Loader" next to the Back / Next buttons (or in the bottom-right corner if unavailable).
9. Live DEAT airports and routes are fetched automatically from the DEAT Global Route Network. Routes with assigned aircraft registrations are restricted to those aircraft only. Use Reverse if needed, click "Calculate load preview" (cancelable anytime), and inspect the proposed contracts.
10. Click "Load N contracts" to load the previewed contracts onto your flight in a single request.
11. Click "Reload Pilops page" once verified.

${authOverview}

NETWORK AND MODEL
- Pulls live active DEAT airports and routes from the public read-only DEAT Global Route Network Firestore REST document (no Firebase SDK or API key required).
- Fetches active DEAT Airlines company routes from /route/list and live aircraft state from /flight/current.
- Reads contract listings from /goods/<ICAO> filtered by relevant itinerary routes.
- Submits /goods/flight/sync only when you click "Load N contracts" after reviewing the preview.
- Preserves all existing loaded contract IDs; adds new contracts only.
- Passenger candidates target the next stop; cargo candidates target any upcoming stop along the itinerary.
- Does not set destination, refuel, unload contracts, or start flights.

SAFETY
- Do not change fuel or contracts in another tab while previewing or applying.
- Previews expire after 2 minutes (click "Recalculate preview" in the bottom bar to refresh); live flight state is re-checked right before POST.
- Only one POST is attempted per confirmation, followed by manifest verification against /flight/current.
- No telemetry or external libraries are bundled.
`;
}
