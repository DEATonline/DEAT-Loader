import JSZip from 'jszip';
import {
  buildManifestJson,
  buildPopupHtml,
  buildPopupJs,
  buildReadmeTxt,
  type ExtensionVariant,
} from './files/manifestAndPopup';
import { buildBackgroundJs, buildModelJs } from './files/backgroundAndModel';
import { buildContentJs } from './files/contentScript';

export type { ExtensionVariant };

export const LOGO_ASSET_URL = '/assets/deat-logo.png';

export interface ExtensionFileEntry {
  name: string;
  kind: 'code' | 'image';
  language: 'json' | 'javascript' | 'html' | 'text' | 'png';
  statusLabel: string;
  summary: string;
  content?: string;
  assetUrl?: string;
  byteSize: number;
  lineCount: number;
}

export interface AuditFinding {
  id: string;
  originalFile: string;
  riskCategory: string;
  triggerReason: string;
  remediation: string;
}

export interface ParityItem {
  feature: string;
  detail: string;
}

export const AUDIT_FINDINGS: AuditFinding[] = [
  {
    id: 'main-world-hook',
    originalFile: 'auth-observer.js + manifest.json',
    riskCategory: 'High heuristic weight',
    triggerReason:
      'Injected into "world": "MAIN" at document_start to monkey-patch window.fetch and XMLHttpRequest.prototype.{open, setRequestHeader, send} with Reflect.apply and extract Authorization: Bearer headers. Defender ML (Wacatac.C!ml) treats this pattern as a browser token-stealer signature.',
    remediation:
      'Deleted auth-observer.js and removed "world": "MAIN" and document_start completely. Standard build uses Chrome’s official declared chrome.webRequest.onBeforeSendHeaders listener in background.js (with both apiv2.pilops.com and pilops.com in host_permissions). Manual-only build removes even webRequest.',
  },
  {
    id: 'postmessage-bridge',
    originalFile: 'auth-bridge.js',
    riskCategory: 'High heuristic weight',
    triggerReason:
      'Relayed Bearer tokens through window.postMessage across the page DOM into chrome.runtime.sendMessage, exposing session tokens to page-context scripts and matching credential-exfiltration bridge patterns.',
    remediation:
      'Deleted auth-bridge.js completely. Tokens never touch page memory or window.postMessage; they stay strictly inside the isolated extension service worker and TRUSTED_CONTEXTS session storage.',
  },
  {
    id: 'forced-autoconnect',
    originalFile: 'background.js',
    riskCategory: 'Consent & trust defect',
    triggerReason:
      'Hardcoded chrome.storage.local.set({ autoConnect: true }) on service worker startup, ignored msg.enabled inside SET_AUTO_CONNECT, and re-enabled autoConnect: true inside CLEAR_TOKEN despite popup copy stating Forget disables it.',
    remediation:
      'Restored genuine opt-in consent: autoConnect defaults to false, SET_AUTO_CONNECT honors the user checkbox, and CLEAR_TOKEN resets autoConnect to false while clearing session storage and cached routes.',
  },
  {
    id: 'minified-formatting',
    originalFile: 'background.js, model.js, popup.js, popup.html',
    riskCategory: 'Medium heuristic weight',
    triggerReason:
      'Compact single-line JS and inline compressed CSS with single-letter identifiers ($/M/q/u/s/f/c) raise entropy and mimic obfuscated trojan scripts inside unsigned local ZIPs.',
    remediation:
      'Rewrote every file as clean, unminified, well-structured ES2022 JavaScript and formatted HTML/CSS with descriptive identifiers and clear comments.',
  },
  {
    id: 'dead-code-and-css',
    originalFile: 'routes.js + content.js',
    riskCategory: 'Hygiene & DOM safety',
    triggerReason:
      'Loaded unused legacy routes.js into every Pilops page, duplicated overriding CSS blocks in Shadow DOM, interpolated chrome.runtime.getURL directly into innerHTML, and patched the aircraft filter onto the DOM after initialization.',
    remediation:
      'Removed unused routes.js from the package, deduplicated Shadow DOM CSS, assigned logo src via DOM property instead of template interpolation, and integrated the registration filter cleanly.',
  },
];

export const FUNCTIONALITY_PARITY: ParityItem[] = [
  {
    feature: 'Live DEAT Global Route Network sync',
    detail:
      'All hardcoded local routes removed. Pulls live active airports and routes directly from the public read-only Firestore REST document (no Firebase SDK or API key required), reconstructing multi-stop chains and direct legs automatically.',
  },
  {
    feature: 'Auto airport, registration & direction enforcement',
    detail:
      'Reads /flight/current on open to match live DEAT routes to your airport, aircraft type, and registration. When map routes specify registrations[], loading is strictly restricted to those assigned aircraft.',
  },
  {
    feature: 'Auto-refresh, per-aircraft routes & mismatch alerts',
    detail:
      'Auto-refreshes when Pilops pages or flights change, remembers the last selected route per aircraft registration, warns early on destination mismatch with one-click reverse, and matches DEAT World Map route colors.',
  },
  {
    feature: 'Cancelable scanning & live connection status',
    detail:
      'Cancel button and progress bar abort multi-route scans cleanly; panel connection indicator updates live whenever a token connects or clears.',
  },
  {
    feature: 'Strict DEAT Airlines & endpoint guards',
    detail:
      'Locks all reads and writes to https://apiv2.pilops.com and DEAT Airlines company ID cmukfezophtjtk00iecgiq8n1.',
  },
  {
    feature: 'One-click load after preview & post-sync verification',
    detail:
      '2-minute preview TTL, live state signature re-check, direct Load button that submits once to /goods/flight/sync without an extra confirmation step, and live manifest verification.',
  },
];

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function countLines(text: string): number {
  return text.split('\n').length;
}

export function getExtensionFiles(variant: ExtensionVariant): ExtensionFileEntry[] {
  const manifest = buildManifestJson(variant);
  const background = buildBackgroundJs(variant);
  const model = buildModelJs();
  const content = buildContentJs();
  const popupHtml = buildPopupHtml(variant);
  const popupJs = buildPopupJs(variant);
  const readme = buildReadmeTxt(variant);

  return [
    {
      name: 'manifest.json',
      kind: 'code',
      language: 'json',
      statusLabel: 'Rewritten',
      summary:
        variant === 'webrequest'
          ? 'Removed "world": "MAIN", document_start, auth-observer.js, auth-bridge.js, and unused routes.js. Declares "webRequest" and host_permissions for apiv2.pilops.com, pilops.com, and firestore.googleapis.com.'
          : 'Removed "world": "MAIN", document_start, auth-observer.js, auth-bridge.js, and unused routes.js. Requests only "storage" permission plus apiv2.pilops.com and firestore.googleapis.com host_permissions.',
      content: manifest,
      byteSize: utf8ByteLength(manifest),
      lineCount: countLines(manifest),
    },
    {
      name: 'background.js',
      kind: 'code',
      language: 'javascript',
      statusLabel: 'Rewritten',
      summary:
        variant === 'webrequest'
          ? 'Uses Chrome’s native chrome.webRequest.onBeforeSendHeaders for pilops.com → apiv2.pilops.com, fetches & unwraps the public DEAT Global Route Network Firestore REST document (no SDK/API key), and enforces DEAT Airlines ownership.'
          : 'Zero header inspection. Handles manual token validation against /user, fetches & unwraps the public DEAT Global Route Network Firestore REST document, and enforces DEAT Airlines ownership.',
      content: background,
      byteSize: utf8ByteLength(background),
      lineCount: countLines(background),
    },
    {
      name: 'model.js',
      kind: 'code',
      language: 'javascript',
      statusLabel: 'Rewritten',
      summary:
        'Unminified, readable rewrite of HopModel with all hardcoded routes removed while preserving identical contract validation, state signatures, multi-pass greedy scoring, and passenger DP knapsack math.',
      content: model,
      byteSize: utf8ByteLength(model),
      lineCount: countLines(model),
    },
    {
      name: 'content.js',
      kind: 'code',
      language: 'javascript',
      statusLabel: 'Rewritten',
      summary:
        'Live DEAT route loader with auto-refresh on flight/page changes, per-aircraft route memory, early destination-mismatch alerts, collapsible setup inputs, DEAT World Map route color accents, scannable route summary, crisp SVG header buttons, draggable panel, and rich post-load success card.',
      content: content,
      byteSize: utf8ByteLength(content),
      lineCount: countLines(content),
    },
    {
      name: 'popup.html',
      kind: 'code',
      language: 'html',
      statusLabel: 'Cleaned',
      summary:
        variant === 'webrequest'
          ? 'Light/Dark theme-synced toolbar popup with SVG theme toggle, Chrome native webRequest auto-connect toggle, and manual Bearer token fallback.'
          : 'Light/Dark theme-synced toolbar popup with SVG theme toggle focused on manual Bearer token entry with no auto-connect toggle.',
      content: popupHtml,
      byteSize: utf8ByteLength(popupHtml),
      lineCount: countLines(popupHtml),
    },
    {
      name: 'popup.js',
      kind: 'code',
      language: 'javascript',
      statusLabel: 'Rewritten',
      summary:
        'Clear event listeners, status formatting, and two-way Light/Dark theme synchronization with the in-page loader via chrome.storage.local.',
      content: popupJs,
      byteSize: utf8ByteLength(popupJs),
      lineCount: countLines(popupJs),
    },
    {
      name: 'README.txt',
      kind: 'code',
      language: 'text',
      statusLabel: 'Updated',
      summary:
        'Updated to v1.7.1: one-click contract loading directly from the Load button and removed idle bottom status notices.',
      content: readme,
      byteSize: utf8ByteLength(readme),
      lineCount: countLines(readme),
    },
    {
      name: 'icon-16.png',
      kind: 'image',
      language: 'png',
      statusLabel: 'Icon',
      summary: '16×16 DEAT emblem PNG rendered from the official vector SVG for Chrome toolbar & favicons.',
      assetUrl: '/assets/icon-16.png',
      byteSize: 0,
      lineCount: 0,
    },
    {
      name: 'icon-32.png',
      kind: 'image',
      language: 'png',
      statusLabel: 'Icon',
      summary: '32×32 DEAT emblem PNG rendered from the official vector SVG for HiDPI browser toolbar.',
      assetUrl: '/assets/icon-32.png',
      byteSize: 0,
      lineCount: 0,
    },
    {
      name: 'icon-48.png',
      kind: 'image',
      language: 'png',
      statusLabel: 'Icon',
      summary: '48×48 DEAT emblem PNG rendered from the official vector SVG for chrome://extensions.',
      assetUrl: '/assets/icon-48.png',
      byteSize: 0,
      lineCount: 0,
    },
    {
      name: 'icon-128.png',
      kind: 'image',
      language: 'png',
      statusLabel: 'Icon',
      summary: '128×128 DEAT emblem PNG rendered from the official vector SVG for extension listings and installation.',
      assetUrl: '/assets/icon-128.png',
      byteSize: 0,
      lineCount: 0,
    },
    {
      name: 'deat-logo.png',
      kind: 'image',
      language: 'png',
      statusLabel: 'Asset',
      summary: 'Original DEAT Airlines brand icon bundled untouched in the extension package.',
      assetUrl: LOGO_ASSET_URL,
      byteSize: 0,
      lineCount: 0,
    },
  ];
}

export async function downloadExtensionZip(variant: ExtensionVariant): Promise<string> {
  const zip = new JSZip();
  const folderName =
    variant === 'webrequest'
      ? 'deat-loader-v1.7.1-standard'
      : 'deat-loader-v1.7.1-manual-only';

  const rootFolder = zip.folder(folderName);
  if (!rootFolder) {
    throw new Error('Could not initialize ZIP archive.');
  }

  const files = getExtensionFiles(variant);

  for (const file of files) {
    if (file.kind === 'code' && file.content !== undefined) {
      rootFolder.file(file.name, file.content);
    } else if (file.kind === 'image' && file.assetUrl) {
      const response = await fetch(file.assetUrl);
      if (!response.ok) {
        throw new Error(`Could not include ${file.name} in the archive.`);
      }
      const buffer = await response.arrayBuffer();
      rootFolder.file(file.name, buffer);
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `${folderName}.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);

  return `${folderName}.zip`;
}

export function downloadSingleFile(file: ExtensionFileEntry): void {
  if (file.kind === 'image' && file.assetUrl) {
    const anchor = document.createElement('a');
    anchor.href = file.assetUrl;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return;
  }

  if (file.content === undefined) {
    return;
  }

  const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}
