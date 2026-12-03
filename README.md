# DEAT Loader

A Manifest V3 Chrome extension for **DEAT Airlines** pilots on [Pilops](https://pilops.com). It docks a **DEAT Loader** button beside the flight navigation controls, syncs live routes from the DEAT Global Route Network, previews the highest-value passenger and cargo contracts that fit within your aircraft's seat and weight limits, and only loads contracts after you explicitly review and confirm.

## Features

- **Live DEAT Route Network sync** — Automatically loads active DEAT routes, multi-stop chains, return directions, and aircraft registration assignments.
- **Smart load optimization** — Selects passengers for your next stop and cargo for all upcoming stops along the route while respecting your planned fuel, weight capacity, and seat limits.
- **Strict preview-before-load safety** — Never loads contracts automatically, never changes your destination or fuel, never starts a flight, and keeps all existing onboard contracts untouched.
- **DEAT Airlines aircraft verification** — Restricted exclusively to DEAT Airlines aircraft.
- **Docked & draggable UI** — Docks next to Pilops's navigation buttons, supports Light/Dark themes in both the panel and toolbar popup, remembers your last route per aircraft, and detects destination mismatches early.

## Installing the Extension (Pilots)

1. Download the latest release ZIP (`deat-loader-v1.7.1-standard.zip`) from **Releases** (or export it using the local builder below) and extract it to a folder on your computer.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted extension folder (the folder containing `manifest.json`).
5. Click the **DEAT Loader** icon in your Chrome toolbar, enable **Automatic connection** (or paste your Pilops Bearer token manually), and refresh `pilops.com`.
6. Open your active flight in Pilops and click **DEAT Loader** to preview and approve your load.

> **Note on Chrome permissions:**
> - **Standard build** uses Chrome's native `webRequest` API scoped strictly to `https://pilops.com` → `https://apiv2.pilops.com/*` so you don't have to paste your token manually.
> - **Manual Token Only build** removes `webRequest` completely and only requires `storage` permission if you prefer pasting your token in the toolbar popup.
> - Your session token is stored only in `chrome.storage.session` (cleared automatically when Chrome closes) and is sent exclusively to `https://apiv2.pilops.com`.

## Building the Extension Packages Locally

This repository contains the local React + Vite package builder used to inspect and export both Chrome extension ZIP variants.

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser and click **Download Standard ZIP** or **Download Manual-Only ZIP**.

## License

MIT — see [LICENSE](./LICENSE).
