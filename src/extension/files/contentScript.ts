export function buildContentJs(): string {
  return `'use strict';

(() => {
  if (globalThis.__pilopsHopInstalled) {
    return;
  }
  globalThis.__pilopsHopInstalled = true;

  const model = globalThis.HopModel;
  const KG_PER_LB = 0.45359237;
  const PREVIEW_TTL_MS = 120_000;
  const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000;
  const MAX_FUEL_API_FIELD = 'fuelCapacity';
  const FLOAT_TOLERANCE = 1e-7;

  const CUSTOM_ROUTE_OPTION = {
    id: 'custom',
    reverseId: null,
    kind: 'custom',
    name: 'Custom itinerary...',
    routeType: '',
    aircraftTypes: [],
    registrations: [],
    color: '',
    cargoHopping: false,
    airports: null,
    text: 'Custom itinerary...',
  };

  function normalizeAircraftToken(value) {
    return String(value || '')
      .toUpperCase()
      .replace(/\\([^)]*\\)/g, ' ')
      .replace(/\\bBOEING\\s*/g, 'B')
      .replace(/\\bAIRBUS\\s*/g, 'A')
      .replace(/[^A-Z0-9]/g, '');
  }

  function extractAircraftTypeTokens(flight) {
    const acType = flight?.aircraft?.type;
    if (!acType || typeof acType !== 'object') {
      return [];
    }
    const rawValues = [
      acType.name,
      acType.model,
      acType.code,
      acType.icao,
      acType.shortName,
      acType.displayName,
    ].filter((v) => typeof v === 'string' && v.trim());
    return [...new Set(rawValues.map(normalizeAircraftToken).filter(Boolean))];
  }

  function getAircraftTypeLabel(flight) {
    const acType = flight?.aircraft?.type;
    if (!acType || typeof acType !== 'object') {
      return '';
    }
    return String(acType.code || acType.icao || acType.name || acType.model || '').trim();
  }

  function aircraftMatchesRoute(liveTokens, routeAircraftTypes) {
    if (!liveTokens.length || !Array.isArray(routeAircraftTypes) || routeAircraftTypes.length === 0) {
      return true;
    }
    const routeTokens = routeAircraftTypes.map(normalizeAircraftToken).filter(Boolean);
    if (!routeTokens.length) {
      return true;
    }
    return routeTokens.some((routeToken) =>
      liveTokens.some(
        (liveToken) =>
          liveToken === routeToken ||
          liveToken.includes(routeToken) ||
          routeToken.includes(liveToken)
      )
    );
  }

  function buildLiveNetworkState(networkData) {
    const airportsMap = new Map();
    const allAirportsMap = new Map();
    const rawAirports = Array.isArray(networkData?.airports) ? networkData.airports : [];
    for (const airport of rawAirports) {
      if (!airport) {
        continue;
      }
      const icao = String(airport.icao || '').trim().toUpperCase();
      if (!/^[A-Z]{4}$/.test(icao)) {
        continue;
      }
      const airportInfo = {
        icao,
        name: String(airport.name || '').trim(),
        city: String(airport.city || '').trim(),
        lat: Number(airport.lat),
        lon: Number(airport.lon),
        continent: String(airport.continent || '').trim(),
        isHub: Boolean(airport.isHub),
        remarks: String(airport.remarks || '').trim(),
      };
      allAirportsMap.set(icao, airportInfo);
      if (airport.active === false) {
        continue;
      }
      airportsMap.set(icao, airportInfo);
    }

    const rawRoutes = Array.isArray(networkData?.routes) ? networkData.routes : [];
    const activeLegs = [];
    for (const route of rawRoutes) {
      if (!route || route.active === false) {
        continue;
      }
      const origin = String(route.origin || '').trim().toUpperCase();
      const dest = String(route.dest || '').trim().toUpperCase();
      if (!/^[A-Z]{4}$/.test(origin) || !/^[A-Z]{4}$/.test(dest) || origin === dest) {
        continue;
      }
      if (airportsMap.size > 0 && (!airportsMap.has(origin) || !airportsMap.has(dest))) {
        continue;
      }
      const aircraftTypes = Array.isArray(route.aircraftTypes)
        ? route.aircraftTypes.map((t) => String(t || '').trim()).filter(Boolean)
        : [];
      const registrations = Array.isArray(route.registrations)
        ? [
            ...new Set(
              route.registrations.map((r) => String(r || '').trim().toUpperCase()).filter(Boolean)
            ),
          ]
        : [];
      activeLegs.push({
        origin,
        dest,
        aircraftTypes,
        registrations,
        routeType: String(route.type || '').trim(),
        remarks: String(route.remarks || '').trim(),
        color: String(route.color || '').trim(),
        cargoHopping: Boolean(route.cargoHopping),
      });
    }

    const pairRestrictionAccumulator = new Map();
    for (const leg of activeLegs) {
      const pairKey = [leg.origin, leg.dest].sort().join('|');
      if (!pairRestrictionAccumulator.has(pairKey)) {
        pairRestrictionAccumulator.set(pairKey, {
          unrestricted: false,
          registrations: new Set(),
        });
      }
      const entry = pairRestrictionAccumulator.get(pairKey);
      if (leg.registrations.length === 0) {
        entry.unrestricted = true;
      } else {
        for (const reg of leg.registrations) {
          entry.registrations.add(reg);
        }
      }
    }

    const restrictedPairs = new Map();
    for (const [pairKey, entry] of pairRestrictionAccumulator.entries()) {
      if (!entry.unrestricted && entry.registrations.size > 0) {
        restrictedPairs.set(pairKey, [...entry.registrations]);
      }
    }

    const cargoHopByColor = new Map();
    const directLegs = [];

    for (const leg of activeLegs) {
      if (leg.cargoHopping) {
        const colorKey = leg.color.toLowerCase() || '__default__';
        if (!cargoHopByColor.has(colorKey)) {
          cargoHopByColor.set(colorKey, []);
        }
        cargoHopByColor.get(colorKey).push(leg);
      } else {
        directLegs.push(leg);
      }
    }

    const multiStopRoutes = [];
    const directLegMap = new Map();
    let chainCounter = 0;

    const emitChainPair = (airports, kind, compLegs, colorKey) => {
      if (airports.length < 2) {
        return;
      }
      const idx = ++chainCounter;
      const fwdId = \`chain-\${idx}-fwd\`;
      const revId = \`chain-\${idx}-rev\`;
      const reversed = [...airports].reverse();
      const mergedAircraft = [...new Set(compLegs.flatMap((l) => l.aircraftTypes))];
      const mergedRegistrations = [...new Set(compLegs.flatMap((l) => l.registrations))];
      const mergedTypes = [...new Set(compLegs.map((l) => l.routeType).filter(Boolean))];
      const routeType = mergedTypes.join(' / ');
      const labelPrefix = mergedAircraft[0] || routeType || 'DEAT';

      multiStopRoutes.push({
        id: fwdId,
        reverseId: revId,
        kind,
        name: \`\${labelPrefix} (\${airports[0]}–\${airports[airports.length - 1]})\`,
        routeType,
        aircraftTypes: mergedAircraft,
        registrations: mergedRegistrations,
        color: colorKey === '__default__' ? '' : colorKey,
        cargoHopping: true,
        airports,
        text: airports.join(' -> '),
      });
      multiStopRoutes.push({
        id: revId,
        reverseId: fwdId,
        kind,
        name: \`\${labelPrefix} (\${reversed[0]}–\${reversed[reversed.length - 1]})\`,
        routeType,
        aircraftTypes: mergedAircraft,
        registrations: mergedRegistrations,
        color: colorKey === '__default__' ? '' : colorKey,
        cargoHopping: true,
        airports: reversed,
        text: reversed.join(' -> '),
      });
    };

    for (const [colorKey, colorLegs] of cargoHopByColor.entries()) {
      const adj = new Map();
      const firstSeenOrder = new Map();
      let seenIdx = 0;

      const ensureNode = (icao) => {
        if (!adj.has(icao)) {
          adj.set(icao, new Set());
        }
      };

      for (const leg of colorLegs) {
        ensureNode(leg.origin);
        ensureNode(leg.dest);
        adj.get(leg.origin).add(leg.dest);
        adj.get(leg.dest).add(leg.origin);
        if (!firstSeenOrder.has(leg.origin)) {
          firstSeenOrder.set(leg.origin, seenIdx++);
        }
        if (!firstSeenOrder.has(leg.dest)) {
          firstSeenOrder.set(leg.dest, seenIdx++);
        }
      }

      const visitedComp = new Set();
      for (const startNode of adj.keys()) {
        if (visitedComp.has(startNode)) {
          continue;
        }

        const compNodes = [];
        const queue = [startNode];
        visitedComp.add(startNode);
        while (queue.length > 0) {
          const cur = queue.shift();
          compNodes.push(cur);
          for (const neighbor of adj.get(cur)) {
            if (!visitedComp.has(neighbor)) {
              visitedComp.add(neighbor);
              queue.push(neighbor);
            }
          }
        }

        const compSet = new Set(compNodes);
        const compLegs = colorLegs.filter(
          (leg) => compSet.has(leg.origin) && compSet.has(leg.dest)
        );
        const maxDeg = Math.max(0, ...compNodes.map((n) => adj.get(n).size));
        const endpoints = compNodes
          .filter((n) => adj.get(n).size === 1)
          .sort((a, b) => (firstSeenOrder.get(a) ?? 9999) - (firstSeenOrder.get(b) ?? 9999));

        if (maxDeg <= 2 && endpoints.length >= 2) {
          const path = [endpoints[0]];
          let prev = null;
          let cur = endpoints[0];
          while (true) {
            const next = [...adj.get(cur)].find((n) => n !== prev && !path.includes(n));
            if (!next) {
              break;
            }
            path.push(next);
            prev = cur;
            cur = next;
          }
          emitChainPair(path, 'chain', compLegs, colorKey);
        } else if (maxDeg <= 2) {
          const orderedNodes = [...compNodes].sort(
            (a, b) => (firstSeenOrder.get(a) ?? 9999) - (firstSeenOrder.get(b) ?? 9999)
          );
          const path = [orderedNodes[0]];
          let prev = null;
          let cur = orderedNodes[0];
          while (true) {
            const next = [...adj.get(cur)].find((n) => n !== prev && !path.includes(n));
            if (!next) {
              break;
            }
            path.push(next);
            prev = cur;
            cur = next;
          }
          emitChainPair(path, 'cycle', compLegs, colorKey);
        } else {
          const roots = endpoints.length >= 2 ? endpoints : compNodes;
          let bestPath = [];
          let steps = 0;
          const dfs = (node, path) => {
            if (++steps > 5000) {
              return;
            }
            if (path.length > bestPath.length) {
              bestPath = [...path];
            }
            for (const neighbor of adj.get(node)) {
              if (!path.includes(neighbor)) {
                path.push(neighbor);
                dfs(neighbor, path);
                path.pop();
              }
            }
          };
          for (const root of roots) {
            if (steps > 5000) {
              break;
            }
            dfs(root, [root]);
          }
          emitChainPair(bestPath, 'chain', compLegs, colorKey);
        }
      }
    }

    for (const leg of directLegs) {
      const pairs = [
        [leg.origin, leg.dest],
        [leg.dest, leg.origin],
      ];
      for (const [fromIcao, toIcao] of pairs) {
        const id = \`direct-\${fromIcao}-\${toIcao}\`;
        const reverseId = \`direct-\${toIcao}-\${fromIcao}\`;
        if (!directLegMap.has(id)) {
          directLegMap.set(id, {
            id,
            reverseId,
            kind: 'direct',
            name: \`\${leg.routeType || 'Direct'} (\${fromIcao}–\${toIcao})\`,
            routeType: leg.routeType,
            aircraftTypes: [...leg.aircraftTypes],
            registrations: [...leg.registrations],
            color: leg.color,
            cargoHopping: false,
            airports: [fromIcao, toIcao],
            text: \`\${fromIcao} -> \${toIcao}\`,
          });
        } else {
          const existing = directLegMap.get(id);
          const mergedTypes = new Set([...existing.aircraftTypes, ...leg.aircraftTypes]);
          existing.aircraftTypes = [...mergedTypes];
          if (existing.registrations.length === 0 || leg.registrations.length === 0) {
            existing.registrations = [];
          } else {
            existing.registrations = [
              ...new Set([...existing.registrations, ...leg.registrations]),
            ];
          }
        }
      }
    }

    const directRoutes = [...directLegMap.values()].sort((a, b) => a.text.localeCompare(b.text));
    const allRoutes = [...multiStopRoutes, ...directRoutes, CUSTOM_ROUTE_OPTION];
    const routesById = new Map(allRoutes.map((route) => [route.id, route]));

    return {
      airportsByIcao: airportsMap,
      allAirportsByIcao: allAirportsMap,
      allRoutes,
      routesById,
      restrictedPairs,
      multiStopCount: Math.floor(multiStopRoutes.length / 2),
      directCount: Math.floor(directRoutes.length / 2),
      updatedAt: networkData?.updatedAt || null,
    };
  }

  const PANEL_STYLES = \`
:host {
  all: initial;
  background: transparent !important;
}
.deat-root {
  --canvas: #0a0e16;
  --surface: #141b28;
  --surface-modal: #121824;
  --inset: rgba(255, 255, 255, 0.045);
  --inset-strong: rgba(255, 255, 255, 0.07);
  --inset-hover: rgba(255, 255, 255, 0.09);
  --border-outer: rgba(255, 255, 255, 0.12);
  --border-inner: rgba(255, 255, 255, 0.08);
  --ink: #f1f5f9;
  --ink-secondary: #cbd5e1;
  --ink-muted: #94a3b8;
  --contrast-bg: #f1f5f9;
  --contrast-bg-hover: #e2e8f0;
  --contrast-ink: #12161f;
  --deat-red: #ee1c25;
  --deat-red-hover: #d8161f;
  --deat-red-press: #cc121a;
  --deat-red-ring: rgba(238, 28, 37, 0.18);
  --red-cta-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.50);
  --ok: #22c55e;
  --ok-ink: #052e16;
  --ok-bg: rgba(34, 197, 94, 0.12);
  --ok-border: rgba(34, 197, 94, 0.34);
  --warn: #f59e0b;
  --warn-bg: rgba(245, 158, 11, 0.12);
  --warn-border: rgba(245, 158, 11, 0.35);
  --err: #f87171;
  --err-bg: rgba(248, 113, 113, 0.12);
  --err-border: rgba(248, 113, 113, 0.35);
  --pax-accent: #a78bfa;
  --cargo-accent: #38bdf8;
  --fuel-accent: #f59e0b;
  --panel-shadow: 0 16px 38px -12px rgba(0, 0, 0, 0.65), 0 2px 10px -2px rgba(0, 0, 0, 0.40);
  --spring: cubic-bezier(0.16, 1, 0.3, 1);
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
  --font-tech: "Barlow", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
  font: 13px/1.45 var(--font-sans);
  color: var(--ink);
  color-scheme: dark;
  -webkit-font-smoothing: antialiased;
}
.deat-root[data-deat-theme="light"] {
  --canvas: #eef2f7;
  --surface: #ffffff;
  --surface-modal: #ffffff;
  --inset: rgba(0, 0, 0, 0.03);
  --inset-strong: rgba(0, 0, 0, 0.045);
  --inset-hover: rgba(0, 0, 0, 0.065);
  --border-outer: rgba(15, 23, 42, 0.10);
  --border-inner: rgba(0, 0, 0, 0.06);
  --ink: #12161f;
  --ink-secondary: #47505e;
  --ink-muted: #6e7785;
  --contrast-bg: #12161f;
  --contrast-bg-hover: #1e2433;
  --contrast-ink: #ffffff;
  --deat-red: #ee1c25;
  --deat-red-hover: #d8161f;
  --deat-red-press: #cc121a;
  --deat-red-ring: rgba(238, 28, 37, 0.12);
  --red-cta-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.50);
  --ok: #15803d;
  --ok-ink: #ffffff;
  --ok-bg: rgba(21, 128, 61, 0.08);
  --ok-border: rgba(21, 128, 61, 0.28);
  --warn: #b45309;
  --warn-bg: rgba(245, 158, 11, 0.12);
  --warn-border: rgba(245, 158, 11, 0.35);
  --err: #dc2626;
  --err-bg: rgba(220, 38, 38, 0.08);
  --err-border: rgba(220, 38, 38, 0.28);
  --pax-accent: #6d28d9;
  --cargo-accent: #0369a1;
  --fuel-accent: #b45309;
  --panel-shadow: 0 12px 32px -12px rgba(15, 23, 42, 0.18), 0 2px 8px -2px rgba(15, 23, 42, 0.08);
  color-scheme: light;
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}
button,
select,
input {
  font: inherit;
}
button {
  cursor: pointer;
  border-radius: 12px;
  border: 1px solid var(--border-outer);
  padding: 9px 14px;
  color: var(--ink);
  background: var(--inset-strong);
  font-weight: 600;
  transition: background-color 180ms var(--spring), border-color 180ms var(--spring), color 180ms var(--spring), transform 140ms var(--spring), box-shadow 180ms var(--spring);
}
button:hover:not(:disabled) {
  background: var(--inset-hover);
}
button:active:not(:disabled) {
  transform: scale(0.98);
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--deat-red);
  outline-offset: 2px;
}
select:focus-visible,
input:focus-visible {
  outline: none;
  border-color: var(--deat-red) !important;
  box-shadow: 0 0 0 3px var(--deat-red-ring);
}
@keyframes deat-panel-enter {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@keyframes deat-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
.box {
  display: none;
  position: fixed;
  right: 20px;
  bottom: 68px;
  width: 472px;
  max-width: calc(100vw - 32px);
  max-height: min(820px, calc(100dvh - 88px));
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border-outer);
  border-radius: 22px;
  box-shadow: var(--panel-shadow);
  padding: 0;
  pointer-events: auto;
  z-index: 2147483647;
  animation: deat-panel-enter 220ms var(--spring) both;
}
.box-shell {
  display: flex;
  flex-direction: column;
  max-height: min(820px, calc(100dvh - 88px));
  width: 100%;
}
.box-scroll {
  flex: 1 1 auto;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  padding: 14px 16px 16px;
  scrollbar-width: thin;
}
.brand-header {
  position: relative;
  overflow: hidden;
  flex-shrink: 0;
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  gap: 11px;
  align-items: center;
  padding: 14px 16px;
  background: var(--deat-red);
  color: #ffffff;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.brand-header.dragging {
  cursor: grabbing;
}
.brand-arcs {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  opacity: 0.20;
}
.brand-emblem {
  position: relative;
  z-index: 1;
  width: 36px;
  height: 36px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.22);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.brand-emblem svg {
  width: 22px;
  height: 22px;
  display: block;
}
.brand-text {
  position: relative;
  z-index: 1;
  min-width: 0;
}
h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  font-style: normal;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: #ffffff;
}
h3 em {
  font-style: italic;
  font-weight: 800;
}
.muted {
  font-size: 11px;
  color: var(--ink-muted);
  line-height: 1.4;
}
.header-actions {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: center;
}
.refresh-loader,
.theme-toggle,
.close {
  width: 32px;
  height: 32px;
  margin: 0;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.18);
  border: 1px solid rgba(255, 255, 255, 0.20);
  border-radius: 9999px;
  color: #ffffff;
}
.refresh-loader svg,
.theme-toggle svg,
.close svg {
  width: 15px;
  height: 15px;
  display: block;
}
.refresh-loader.spinning svg {
  animation: deat-spin 0.85s linear infinite;
}
.refresh-loader:hover:not(:disabled),
.theme-toggle:hover:not(:disabled),
.close:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.28);
  border-color: rgba(255, 255, 255, 0.32);
  color: #ffffff;
}
.refresh-loader:focus-visible,
.theme-toggle:focus-visible,
.close:focus-visible {
  outline: 2px solid #ffffff;
  outline-offset: 2px;
}
.connection {
  display: inline-block;
  margin-top: 2px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.25;
  color: rgba(255, 255, 255, 0.84);
}
.connection.good {
  color: #ffffff;
}
.setup-card {
  padding: 16px;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
  margin-bottom: 12px;
}
.setup-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}
.setup-copy {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--ink-secondary);
  line-height: 1.45;
}
.setup-step-list {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.setup-step {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--border-inner);
  background: var(--surface);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--ink-secondary);
}
.setup-step.active {
  border-color: var(--deat-red);
  color: var(--ink);
}
.setup-step.done {
  border-color: var(--ok-border);
  background: var(--ok-bg);
  color: var(--ink-secondary);
}
.setup-badge {
  width: 24px;
  height: 24px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 700;
  background: var(--inset-strong);
  border: 1px solid var(--border-outer);
  color: var(--ink-muted);
}
.setup-step.active .setup-badge {
  background: var(--deat-red);
  border-color: var(--deat-red);
  color: #ffffff;
}
.setup-step.done .setup-badge {
  background: var(--ok);
  border-color: var(--ok);
  color: var(--ok-ink);
}
.setup-step strong {
  color: var(--ink);
  font-weight: 700;
}
.setup-step-detail {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--ink-muted);
}
.setup-step.active .setup-step-detail {
  color: var(--ink-secondary);
}
.setup-note {
  margin: 0 0 12px;
  font-size: 11.5px;
  color: var(--ink-muted);
  line-height: 1.45;
}
.setup-error {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--err-border);
  background: var(--err-bg);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.45;
}
.setup-actions {
  display: flex;
  gap: 8px;
}
.setup-refresh {
  flex: 1;
  height: 40px;
  font-weight: 700;
  background: var(--contrast-bg);
  border-color: var(--contrast-bg);
  color: var(--contrast-ink);
}
.setup-refresh:hover:not(:disabled) {
  background: var(--contrast-bg-hover);
  border-color: var(--contrast-bg-hover);
}
.setup-refresh.primary {
  background: var(--deat-red);
  border-color: var(--deat-red);
  color: #ffffff;
  box-shadow: var(--red-cta-shadow);
}
.setup-refresh.primary:hover:not(:disabled) {
  background: var(--deat-red-hover);
  border-color: var(--deat-red-hover);
}
.setup-recheck {
  flex: 0 0 auto;
  height: 40px;
  font-weight: 600;
}
.non-deat-card {
  padding: 16px;
  border-radius: 16px;
  border: 1px solid var(--warn-border);
  background: var(--warn-bg);
  margin-bottom: 4px;
}
.non-deat-badge {
  display: inline-block;
  margin-bottom: 8px;
  padding: 3px 10px;
  border-radius: 9999px;
  background: var(--deat-red);
  color: #ffffff;
  font-family: var(--font-tech);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.non-deat-title {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}
.non-deat-copy {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--ink);
  line-height: 1.5;
}
.non-deat-meta {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--ink-secondary);
  line-height: 1.45;
}
.non-deat-actions {
  display: flex;
  gap: 8px;
}
.non-deat-refresh {
  height: 40px;
  background: var(--contrast-bg);
  border-color: var(--contrast-bg);
  color: var(--contrast-ink);
  font-weight: 700;
}
.non-deat-refresh:hover:not(:disabled) {
  background: var(--contrast-bg-hover);
  border-color: var(--contrast-bg-hover);
}
.steps {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  margin-bottom: 12px;
  border-radius: 9999px;
  background: var(--inset-strong);
  border: 1px solid var(--border-inner);
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--ink-muted);
}
.steps span {
  padding: 5px 8px;
  border-radius: 9999px;
  text-align: center;
  transition: background-color 180ms var(--spring), color 180ms var(--spring);
}
.steps .active {
  color: #ffffff;
  background: var(--deat-red);
  box-shadow: 0 4px 12px -4px rgba(238, 28, 37, 0.55);
}
.flight-info-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 12px;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
  overflow: hidden;
}
.flight-info-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 10px 12px;
}
.flight-info-card + .flight-info-card {
  border-left: 1px solid var(--border-inner);
}
.flight-info-icon {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: var(--surface);
  border: 1px solid var(--border-inner);
  color: var(--deat-red);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.flight-info-icon svg {
  width: 15px;
  height: 15px;
  display: block;
}
.flight-info-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.flight-info-primary {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.flight-info-secondary {
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--ink-muted);
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.link-btn {
  padding: 5px 12px;
  border-radius: 9999px;
  border: 1px solid var(--border-outer);
  background: var(--surface);
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}
.link-btn:hover:not(:disabled) {
  background: var(--inset-hover);
}
.route-selector-card {
  margin-bottom: 12px;
  padding: 12px 13px;
  border-radius: 16px;
  border: 1px solid var(--border-outer);
  background: var(--inset);
}
.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
}
.field-label {
  display: block;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: var(--ink-muted);
  margin-bottom: 6px;
}
.field-label-row .field-label {
  margin-bottom: 0;
  color: var(--ink-secondary);
  font-weight: 700;
}
.route-label-icon {
  width: 15px;
  height: 15px;
  color: var(--deat-red);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.route-label-icon svg {
  width: 15px;
  height: 15px;
  display: block;
}
.route-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
}
select,
.custom {
  width: 100%;
  min-width: 0;
  background: var(--surface);
  border: 1.5px solid var(--border-outer);
  border-radius: 12px;
  padding: 9px 12px;
  color: var(--ink);
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  transition: border-color 160ms var(--spring), background-color 160ms var(--spring), box-shadow 160ms var(--spring);
}
select:hover:not(:disabled),
.custom:hover:not(:disabled) {
  border-color: var(--ink-muted);
}
.reverse-route {
  flex: 0 0 auto;
  padding: 9px 12px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  background: var(--surface);
  border: 1.5px solid var(--border-outer);
  color: var(--ink);
}
.reverse-route:hover:not(:disabled) {
  background: var(--inset-hover);
}
.custom {
  display: none;
  margin-top: 8px;
}
.route-strip {
  display: flex;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
  margin: 12px 0 4px;
}
.route-strip.has-active-leg {
  padding-top: 16px;
}
.route-label-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.route-color-dot {
  width: 9px;
  height: 9px;
  border-radius: 9999px;
  flex-shrink: 0;
  border: 1px solid rgba(148, 163, 184, 0.55);
  display: inline-block;
}
.collapsed-inputs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  margin-bottom: 10px;
  border-radius: 12px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
}
.collapsed-inputs-bar[hidden] {
  display: none;
}
.collapsed-inputs-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.collapsed-inputs-text {
  font-size: 12.5px;
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  color: var(--ink-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.collapsed-inputs-text strong {
  color: var(--ink);
  font-weight: 700;
}
.active-leg-group {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 5px;
  border-radius: 12px;
  border: 1.5px solid rgba(238, 28, 37, 0.55);
  background: transparent;
}
.active-leg-caption {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--font-sans);
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: 0.08em;
  line-height: 1;
  color: var(--deat-red);
  white-space: nowrap;
  pointer-events: none;
}
.stop {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 5px 8px;
  border-radius: 9px;
  background: var(--surface);
  border: 1px solid var(--border-inner);
  color: var(--ink-secondary);
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.03em;
  line-height: 1.15;
  text-align: center;
}
.stop-icao {
  font-weight: 700;
}
.stop-name {
  font-family: var(--font-sans);
  font-size: 9.5px;
  font-weight: 500;
  letter-spacing: 0;
  line-height: 1.15;
  opacity: 0.82;
  max-width: 84px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stop.current {
  background: var(--deat-red);
  border-color: var(--deat-red);
  color: #ffffff;
}
.stop.current .stop-name {
  opacity: 0.92;
}
.stop.next {
  background: var(--surface);
  color: var(--ink);
  border-color: var(--deat-red);
}
.stop.past {
  opacity: 0.42;
}
.arrow {
  color: var(--ink-muted);
  font-size: 11px;
  line-height: 1;
}
.arrow.active-leg {
  display: inline-flex;
  align-items: center;
  color: var(--deat-red);
}
.arrow.active-leg svg {
  width: 14px;
  height: 14px;
  display: block;
}
.preview-route-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
}
.preview-route-banner.has-active-leg {
  padding-top: 22px;
}
.preview-route-banner[hidden] {
  display: none;
}
.preview-route-banner .stop {
  background: var(--surface);
}
.preview-route-banner .stop.current {
  background: var(--deat-red);
}
.route-summary {
  margin: 10px 0 0;
  padding: 10px 2px 0;
  border-top: 1px solid var(--border-inner);
  font-size: 12px;
  line-height: 1.4;
  color: var(--ink-secondary);
}
.route-summary.has-box {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  border: 1px solid var(--border-inner);
  background: var(--surface);
}
.route-summary.blocked {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  border: 1px solid var(--err-border);
  background: var(--err-bg);
  color: var(--err);
  font-weight: 600;
}
.loads-visual {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
}
.load-target-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  background: transparent;
}
.load-target-icon {
  width: 15px;
  height: 15px;
  margin-top: 1px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.load-target-icon svg {
  width: 15px;
  height: 15px;
  display: block;
}
.load-target-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.load-type-label {
  font-family: var(--font-tech);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.2;
}
.load-target-row.pax {
  color: var(--pax-accent);
}
.load-target-row.cargo {
  color: var(--cargo-accent);
}
.load-dest-list {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 5px;
  min-width: 0;
}
.load-dest-item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.load-dest-icao {
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 700;
  color: inherit;
}
.load-dest-name {
  font-size: 11px;
  color: inherit;
  opacity: 0.78;
}
.load-dest-sep {
  color: inherit;
  font-size: 10px;
  opacity: 0.55;
}
.route-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.route-status-main {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--ink);
  font-weight: 600;
}
.route-status-main svg {
  width: 15px;
  height: 15px;
  color: var(--deat-red);
  flex-shrink: 0;
}
.dest-mismatch {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--warn-border);
  background: var(--warn-bg);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dest-mismatch[hidden] {
  display: none;
}
.dest-mismatch-title {
  font-weight: 700;
  color: var(--warn);
}
.dest-mismatch-actions {
  display: flex;
  gap: 6px;
}
.dest-mismatch-fix {
  padding: 5px 11px;
  font-size: 11.5px;
  font-weight: 700;
  border-radius: 9999px;
  background: var(--surface);
  border-color: var(--warn-border);
  color: var(--ink);
}
.fuel-block {
  margin-bottom: 12px;
  padding: 11px 13px;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
}
.fuel-row {
  display: flex;
  gap: 8px;
}
.fuel-input {
  width: 100%;
  min-width: 0;
  background: var(--inset-strong);
  color: var(--ink);
  border: 1.5px solid transparent;
  border-radius: 12px;
  padding: 8px 11px;
  font-family: var(--font-tech);
  font-size: 13.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  transition: background-color 160ms var(--spring), border-color 160ms var(--spring), box-shadow 160ms var(--spring);
}
.fuel-input:hover:not(:disabled) {
  background: var(--inset-hover);
}
.fuel-unit {
  padding: 8px 12px;
  font-family: var(--font-tech);
  font-size: 12px;
  font-weight: 700;
  min-width: 54px;
  border-radius: 12px;
  border: 1px solid var(--border-outer);
  background: var(--surface);
  color: var(--ink);
}
.fuel-hint {
  margin-top: 6px;
  font-family: var(--font-tech);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  line-height: 1.35;
}
.fuel-hint.warn {
  color: var(--warn);
}
.preview-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
}
.preview {
  flex: 1;
  width: 100%;
  height: 40px;
  border-radius: 12px;
  background: var(--deat-red);
  border-color: var(--deat-red);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.01em;
  box-shadow: var(--red-cta-shadow);
}
.preview:hover:not(:disabled) {
  background: var(--deat-red-hover);
  border-color: var(--deat-red-hover);
}
.cancel-scan {
  flex: 0 0 auto;
  height: 40px;
  border-radius: 12px;
  background: var(--err-bg);
  border-color: var(--err-border);
  color: var(--err);
  font-weight: 700;
}
.cancel-scan:hover:not(:disabled) {
  filter: brightness(1.06);
}
.scan-progress {
  height: 5px;
  border-radius: 9999px;
  overflow: hidden;
  background: var(--inset-strong);
  margin-top: 10px;
}
.scan-progress-fill {
  height: 100%;
  width: 0%;
  border-radius: 9999px;
  background: var(--deat-red);
  transition: width 180ms var(--spring);
}
.status {
  white-space: pre-wrap;
  font: 12.5px/1.45 var(--font-sans);
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--inset);
  border: 1px solid var(--border-inner);
  color: var(--ink-secondary);
}
.status[data-tone="success"] {
  border-color: var(--ok-border);
  background: var(--ok-bg);
  color: var(--ink);
}
.status[data-tone="warning"] {
  border-color: var(--warn-border);
  background: var(--warn-bg);
  color: var(--ink);
}
.status[data-tone="error"] {
  border-color: var(--err-border);
  background: var(--err-bg);
  color: var(--ink);
}
.success-card {
  margin: 2px 0;
  padding: 16px;
  border-radius: 16px;
  border: 1px solid var(--ok-border);
  background: var(--ok-bg);
}
.success-card[hidden] {
  display: none;
}
.success-head {
  display: flex;
  align-items: center;
  gap: 11px;
  margin-bottom: 14px;
}
.success-icon {
  width: 36px;
  height: 36px;
  border-radius: 9999px;
  background: var(--ok);
  color: var(--ok-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.success-icon svg {
  width: 18px;
  height: 18px;
}
.success-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}
.success-sub {
  margin: 2px 0 0;
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-secondary);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.success-sub svg {
  width: 13px;
  height: 13px;
  color: var(--deat-red);
  flex-shrink: 0;
}
.success-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-bottom: 12px;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--surface);
  overflow: hidden;
}
.success-metric {
  padding: 10px 11px;
}
.success-metric + .success-metric {
  border-left: 1px solid var(--border-inner);
}
.success-metric-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--ink-muted);
  margin-bottom: 4px;
}
.success-metric-label svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.success-metric strong {
  display: block;
  font-family: var(--font-tech);
  font-size: 14.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.success-bar {
  height: 6px;
  border-radius: 9999px;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border-inner);
  margin-bottom: 14px;
}
.success-bar-fill {
  height: 100%;
  border-radius: 9999px;
  background: var(--ok);
  transition: width 220ms var(--spring);
}
.success-bar-fill.over {
  background: var(--err);
}
.success-warn {
  margin: 0 0 12px;
  padding: 9px 11px;
  border-radius: 12px;
  border: 1px solid var(--err-border);
  background: var(--err-bg);
  color: var(--err);
  font-size: 12px;
  font-weight: 600;
}
.refresh-pilops {
  width: 100%;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 14px;
  border-radius: 12px;
  background: var(--contrast-bg);
  border-color: var(--contrast-bg);
  color: var(--contrast-ink);
  font-size: 13px;
  font-weight: 700;
}
.refresh-pilops svg {
  width: 15px;
  height: 15px;
  display: block;
}
.refresh-pilops:hover:not(:disabled) {
  background: var(--contrast-bg-hover);
  border-color: var(--contrast-bg-hover);
}
.results {
  margin-top: 10px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 10px 0;
  border-radius: 16px;
  border: 1px solid var(--border-inner);
  background: var(--inset);
  overflow: hidden;
}
.card {
  padding: 10px 11px;
  background: transparent;
}
.card + .card {
  border-left: 1px solid var(--border-inner);
}
.card-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ink-muted);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  margin-bottom: 4px;
}
.card-label svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.tone-pax {
  color: var(--pax-accent);
}
.tone-cargo {
  color: var(--cargo-accent);
}
.tone-fuel {
  color: var(--fuel-accent);
}
.tone-payout {
  color: var(--ok);
}
.tone-weight {
  color: var(--ink-secondary);
}
.card strong {
  display: block;
  font-family: var(--font-tech);
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.capacity {
  height: 7px;
  border-radius: 9999px;
  overflow: hidden;
  display: flex;
  background: var(--inset-strong);
  margin: 10px 0 8px;
}
.segment {
  height: 100%;
}
.segment.fuel {
  background: #f59e0b;
}
.segment.pax {
  background: #7c3aed;
}
.segment.cargo {
  background: #0284c7;
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-family: var(--font-tech);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-secondary);
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend-item svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
}
.capacity-note {
  margin-top: 6px;
  font-family: var(--font-tech);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 14px 0 7px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ink-secondary);
}
.section-title svg {
  width: 14px;
  height: 14px;
  color: var(--deat-red);
  flex-shrink: 0;
}
.breakdown {
  margin-top: 6px;
}
.group {
  border: 1px solid var(--border-inner);
  background: var(--inset);
  border-radius: 16px;
  margin: 7px 0;
  padding: 10px 12px;
}
.group summary,
summary {
  cursor: pointer;
}
.group summary {
  font-weight: 600;
  font-size: 12.5px;
  color: var(--ink);
}
.group-summary-inner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  vertical-align: middle;
}
.group-summary-inner svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.group-meta {
  margin: 4px 0 0;
  font-family: var(--font-tech);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
}
.contract {
  font: 11.5px/1.5 var(--font-tech);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  color: var(--ink-secondary);
  border-top: 1px solid var(--border-inner);
  margin-top: 8px;
  padding-top: 8px;
}
.approval {
  position: sticky;
  bottom: -16px;
  z-index: 2;
  background: var(--surface);
  margin-top: 12px;
  margin-bottom: -16px;
  padding: 12px 0 16px;
  border-top: 1px solid var(--border-inner);
}
.apply {
  width: 100%;
  height: 40px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 700;
  background: var(--ok);
  border-color: var(--ok);
  color: var(--ok-ink);
}
.apply:hover:not(:disabled) {
  filter: brightness(0.94);
}
.apply.expired {
  background: var(--deat-red);
  border-color: var(--deat-red);
  color: #ffffff;
  box-shadow: var(--red-cta-shadow);
}
.apply.expired:hover:not(:disabled) {
  background: var(--deat-red-hover);
  border-color: var(--deat-red-hover);
  filter: none;
}
.expiry {
  font-family: var(--font-tech);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  margin-bottom: 7px;
}
.footer {
  font-size: 11px;
  color: var(--ink-muted);
  line-height: 1.4;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-inner);
}
@media (prefers-reduced-motion: reduce) {
  .box,
  .refresh-loader.spinning svg {
    animation: none !important;
  }
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
  }
}
\`;

  const DOCK_STYLES = \`
:host {
  --deat-red: #ee1c25;
  --deat-red-hover: #d8161f;
  --deat-red-press: #cc121a;
  --spring: cubic-bezier(0.16, 1, 0.3, 1);
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
  display: inline-flex;
  align-items: center;
  font: 13px/1 var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
* {
  box-sizing: border-box;
}
.launch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: var(--dock-height, 40px);
  padding: 0 15px;
  background: var(--deat-red);
  border: 1px solid var(--deat-red);
  border-radius: 12px;
  color: #ffffff;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 700;
  font-style: normal;
  letter-spacing: -0.015em;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 180ms var(--spring), border-color 180ms var(--spring), transform 140ms var(--spring), box-shadow 180ms var(--spring);
}
.launch-logo {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  display: block;
}
.launch-label {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-style: normal;
  font-weight: 700;
}
.launch-brand {
  font-style: italic;
  font-weight: 800;
}
.launch-state {
  font-style: normal;
  font-weight: 600;
  opacity: 0.90;
}
.launch.floating {
  height: 42px;
  padding: 0 16px;
  border-radius: 9999px;
  box-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.50);
}
.launch.docked {
  box-shadow: 0 8px 20px -6px rgba(238, 28, 37, 0.45);
}
.launch:hover {
  background: var(--deat-red-hover);
  border-color: var(--deat-red-hover);
}
.launch:active {
  background: var(--deat-red-press);
  border-color: var(--deat-red-press);
  transform: scale(0.98);
}
.launch.is-open {
  background: var(--deat-red-press);
  border-color: var(--deat-red-press);
  box-shadow: 0 0 0 3px rgba(238, 28, 37, 0.28);
}
.launch:focus-visible {
  outline: 2px solid var(--deat-red);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .launch {
    transition-duration: 0.01ms !important;
  }
}
\`;

  const HOST_BASE_STYLE =
    'position:fixed;top:0;left:0;width:0;height:0;overflow:visible;background:transparent;pointer-events:none;z-index:2147483647;';

  const host = document.createElement('div');
  host.id = 'pilops-hop-extension';
  host.style.cssText = HOST_BASE_STYLE + 'display:none';

  const shadowRoot = host.attachShadow({ mode: 'closed' });
  const styleEl = document.createElement('style');
  styleEl.textContent = PANEL_STYLES;
  shadowRoot.appendChild(styleEl);

  const dockHost = document.createElement('div');
  dockHost.id = 'pilops-deat-loader-dock';
  dockHost.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;display:none';

  const dockShadow = dockHost.attachShadow({ mode: 'closed' });
  const dockStyleEl = document.createElement('style');
  dockStyleEl.textContent = DOCK_STYLES;
  dockShadow.appendChild(dockStyleEl);

  const DEAT_BUTTON_LOGO_SVG =
    '<svg class="launch-logo" viewBox="79 69 842 842" xmlns="http://www.w3.org/2000/svg" fill-rule="evenodd" clip-rule="evenodd" stroke-linejoin="round" stroke-miterlimit="2" aria-hidden="true"><g transform="matrix(2.97583,0,0,2.97583,-5115.365611,-3020.285891)"><g transform="matrix(1.368509,0,0,1.368509,-729.551774,-435.019899)"><path d="M1820.807,1087.736C1820.733,1087.624 1820.593,1087.577 1820.467,1087.622C1820.341,1087.666 1820.261,1087.791 1820.274,1087.924C1821.434,1096.22 1830.806,1145.864 1894.183,1204.553C1913.813,1222.731 1885.395,1260.71 1876.718,1271.367C1876.565,1271.551 1876.571,1271.821 1876.734,1271.997C1876.897,1272.174 1877.165,1272.202 1877.361,1272.063C1895.583,1259.174 1990.444,1192.075 2003.464,1182.866C2003.64,1182.741 2003.708,1182.514 2003.631,1182.313C2003.553,1182.112 2003.349,1181.99 2003.136,1182.016C1988.483,1183.409 1888.082,1188.926 1820.807,1087.736Z" fill="#ffffff"/></g><g transform="matrix(0.954265,0,0,0.954265,113.219774,76.839657)"><path d="M1866.646,1084.6C1917.904,1084.6 1959.519,1126.215 1959.519,1177.474C1959.519,1228.732 1917.904,1270.347 1866.646,1270.347C1815.387,1270.347 1773.772,1228.732 1773.772,1177.474C1773.772,1126.215 1815.387,1084.6 1866.646,1084.6ZM1866.646,1103.659C1825.906,1103.659 1792.831,1136.734 1792.831,1177.474C1792.831,1218.213 1825.906,1251.288 1866.646,1251.288C1907.385,1251.288 1940.46,1218.213 1940.46,1177.474C1940.46,1136.734 1907.385,1103.659 1866.646,1103.659Z" fill="#ffffff"/></g></g></svg>';

  const HEADER_ARCS_SVG =
    '<svg class="brand-arcs" viewBox="0 0 472 72" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M-12 64 Q 130 -6 290 42 T 492 14" stroke="#ffffff" stroke-width="1.4" stroke-dasharray="4 5" stroke-linecap="round"/><path d="M44 74 Q 210 18 398 66" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="3 6" stroke-linecap="round"/><circle cx="290" cy="42" r="2.5" fill="#ffffff"/><circle cx="398" cy="66" r="2" fill="#ffffff"/></svg>';

  const launchButton = document.createElement('button');
  launchButton.className = 'launch floating';
  launchButton.type = 'button';
  launchButton.setAttribute('aria-expanded', 'false');
  launchButton.innerHTML =
    DEAT_BUTTON_LOGO_SVG +
    '<span class="launch-label"><em class="launch-brand">DEAT</em><span>Loader</span></span>' +
    '<span class="launch-state" hidden></span>';
  const launchStateEl = launchButton.querySelector('.launch-state');
  dockShadow.appendChild(launchButton);

  function setLaunchButtonState(suffix = '') {
    if (!launchStateEl) {
      return;
    }
    if (suffix) {
      launchStateEl.textContent = \`· \${suffix}\`;
      launchStateEl.hidden = false;
    } else {
      launchStateEl.textContent = '';
      launchStateEl.hidden = true;
    }
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'deat-root';
  wrapper.innerHTML = \`
    <section class="box" aria-label="DEAT Loader">
      <div class="box-shell">
        <header class="brand-header" title="Drag to move · Double-click to reset position">
          \${HEADER_ARCS_SVG}
          <span class="brand-emblem" aria-hidden="true">\${DEAT_BUTTON_LOGO_SVG}</span>
          <div class="brand-text">
            <h3><em>DEAT</em> Loader</h3>
            <span class="connection">Checking connection...</span>
          </div>
          <div class="header-actions">
            <button class="refresh-loader" type="button" title="Refresh flight, fuel &amp; live DEAT routes" aria-label="Refresh loader">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
            </button>
            <button class="theme-toggle" type="button" title="Switch to light theme" aria-label="Switch light/dark theme"></button>
            <button class="close" type="button" title="Minimize DEAT Loader" aria-label="Minimize DEAT Loader">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
          </div>
        </header>

        <div class="box-scroll">
          <section class="setup-card" hidden>
            <h4 class="setup-title">Connect your Pilops session</h4>
            <p class="setup-copy">
              Follow these quick steps once to connect automatically:
            </p>
            <ol class="setup-step-list"></ol>
            <p class="setup-note"></p>
            <div class="setup-error" hidden></div>
            <div class="setup-actions">
              <button class="setup-refresh" type="button">Refresh Pilops</button>
              <button class="setup-recheck" type="button">Check status</button>
            </div>
          </section>

          <section class="non-deat-card" hidden role="alert">
            <span class="non-deat-badge">DEAT ONLY</span>
            <h4 class="non-deat-title">DEAT Airlines aircraft only</h4>
            <p class="non-deat-copy">
              DEAT Loader only works for DEAT Airlines aircraft.
            </p>
            <p class="non-deat-meta" hidden></p>
            <div class="non-deat-actions">
              <button class="non-deat-refresh" type="button">↻ Refresh flight check</button>
            </div>
          </section>

          <div class="planner-body">
            <div class="steps">
              <span class="step-route active">1 ROUTE</span>
              <span class="step-preview">2 PREVIEW &amp; LOAD</span>
            </div>

            <div class="collapsed-inputs-bar" hidden>
              <div class="collapsed-inputs-main">
                <span class="route-color-dot collapsed-color-dot" hidden></span>
                <span class="collapsed-inputs-text"></span>
              </div>
              <button class="link-btn expand-inputs-btn" type="button">Change</button>
            </div>

            <div class="setup-inputs">
              <div class="flight-info-grid">
                <div class="flight-info-card" title="Active aircraft">
                  <span class="flight-info-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>
                  </span>
                  <div class="flight-info-text">
                    <span class="flight-info-primary aircraft-type-value">Detecting aircraft...</span>
                    <span class="flight-info-secondary aircraft-reg-value">—</span>
                  </div>
                </div>
                <div class="flight-info-card" title="Departure airport">
                  <span class="flight-info-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3 4 21"/><path d="M16 3l4 18"/><path d="M12 4v2"/><path d="M12 10v3"/><path d="M12 17v3"/><path d="M7.5 18.5h1.5"/><path d="M15 18.5h1.5"/></svg>
                  </span>
                  <div class="flight-info-text">
                    <span class="flight-info-primary airport-name-value">Detecting airport...</span>
                    <span class="flight-info-secondary airport-icao-value">—</span>
                  </div>
                </div>
              </div>

              <div class="route-selector-card">
                <div class="field-label-row">
                  <span class="route-label-group">
                    <span class="route-label-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>
                    </span>
                    <span class="route-color-dot route-field-dot" hidden></span>
                    <label class="field-label" for="deat-route">LIVE DEAT ROUTE</label>
                  </span>
                </div>
                <div class="route-row">
                  <select class="route" id="deat-route"></select>
                  <button class="reverse-route" type="button" title="Flip outbound / return direction">⇄ Reverse</button>
                </div>
                <input class="custom" aria-label="Custom ICAO itinerary" spellcheck="false" placeholder="Example: EGAA EDDP LBWN" />

                <div class="route-strip" aria-label="Itinerary stops"></div>
                <div class="route-summary">Loading live routes from DEAT Global Route Network...</div>
              </div>

              <div class="dest-mismatch" hidden role="alert">
                <div class="dest-mismatch-title">Destination mismatch</div>
                <div class="dest-mismatch-body"></div>
                <div class="dest-mismatch-actions" hidden>
                  <button class="dest-mismatch-fix" type="button">⇄ Reverse to match</button>
                </div>
              </div>

              <div class="fuel-block">
                <label class="field-label" for="hop-fuel">PLANNED TOTAL FUEL (OPTIONAL)</label>
                <div class="fuel-row">
                  <input id="hop-fuel" class="fuel-input" type="number" min="0" step="any" placeholder="Use onboard fuel" />
                  <button class="fuel-unit" type="button" title="Switch weight display between KG and LBS">KG</button>
                </div>
                <div class="fuel-hint">Leave blank to plan with your current onboard fuel.</div>
              </div>

              <div class="preview-row">
                <button class="preview" type="button">Calculate load preview</button>
                <button class="cancel-scan" type="button" hidden>Cancel</button>
              </div>
            </div>

            <div class="scan-progress" hidden aria-label="Route scan progress">
              <div class="scan-progress-fill"></div>
            </div>
            <div class="status" hidden role="status" aria-live="polite"></div>

            <section class="success-card" hidden aria-live="polite">
              <div class="success-head">
                <span class="success-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                </span>
                <div>
                  <h4 class="success-title">Load complete</h4>
                  <p class="success-sub">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>
                    <span class="success-route">All contracts loaded onboard</span>
                  </p>
                </div>
              </div>
              <div class="success-metrics">
                <div class="success-metric">
                  <span class="success-metric-label tone-pax">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                    PAX
                  </span>
                  <strong class="success-pax">—</strong>
                </div>
                <div class="success-metric">
                  <span class="success-metric-label tone-weight">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></svg>
                    WEIGHT
                  </span>
                  <strong class="success-weight">—</strong>
                </div>
                <div class="success-metric">
                  <span class="success-metric-label tone-cargo">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>
                    CONTRACTS
                  </span>
                  <strong class="success-contracts">—</strong>
                </div>
              </div>
              <div class="success-bar"><div class="success-bar-fill"></div></div>
              <p class="success-warn" hidden></p>
              <button class="refresh-pilops" type="button">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                <span>Reload Pilops page</span>
              </button>
            </section>

            <section class="results" hidden>
              <div class="preview-route-banner" hidden></div>
              <div class="cards"></div>
              <div class="capacity" aria-label="Weight capacity breakdown"></div>
              <div class="legend"></div>
              <div class="capacity-note muted"></div>
              <h4 class="section-title">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/></svg>
                <span>Contracts to add</span>
              </h4>
              <div class="breakdown"></div>
              <p class="muted">
                Shows contract payouts only (not net profit). Existing contracts stay onboard untouched.
              </p>
            </section>

            <div class="approval" hidden>
              <div class="expiry"></div>
              <button class="apply" type="button" disabled>Calculate preview to enable loading</button>
            </div>
          </div>

          <div class="footer">
            Adds contracts only · Never changes fuel, destination, or starts flights.
          </div>
        </div>
      </div>
    </section>
  \`;
  shadowRoot.appendChild(wrapper);

  const selectEl = (selector) => shadowRoot.querySelector(selector);

  const brandHeader = selectEl('.brand-header');
  const setupCard = selectEl('.setup-card');
  const setupTitle = selectEl('.setup-title');
  const setupCopy = selectEl('.setup-copy');
  const setupStepList = selectEl('.setup-step-list');
  const setupNote = selectEl('.setup-note');
  const setupError = selectEl('.setup-error');
  const setupRefreshButton = selectEl('.setup-refresh');
  const setupRecheckButton = selectEl('.setup-recheck');
  const nonDeatCard = selectEl('.non-deat-card');
  const nonDeatMeta = selectEl('.non-deat-meta');
  const nonDeatRefreshButton = selectEl('.non-deat-refresh');
  const plannerBody = selectEl('.planner-body');
  const setupInputsContainer = selectEl('.setup-inputs');
  const collapsedInputsBar = selectEl('.collapsed-inputs-bar');
  const collapsedColorDot = selectEl('.collapsed-color-dot');
  const collapsedInputsText = selectEl('.collapsed-inputs-text');
  const expandInputsButton = selectEl('.expand-inputs-btn');
  const routeFieldDot = selectEl('.route-field-dot');
  const routeSummaryEl = selectEl('.route-summary');
  const destMismatchEl = selectEl('.dest-mismatch');
  const destMismatchBody = selectEl('.dest-mismatch-body');
  const destMismatchActions = selectEl('.dest-mismatch-actions');
  const destMismatchFixButton = selectEl('.dest-mismatch-fix');
  const footerEl = selectEl('.footer');
  const previewRouteBanner = selectEl('.preview-route-banner');
  const aircraftTypeValue = selectEl('.aircraft-type-value');
  const aircraftRegValue = selectEl('.aircraft-reg-value');
  const airportNameValue = selectEl('.airport-name-value');
  const airportIcaoValue = selectEl('.airport-icao-value');
  const routeSelect = selectEl('.route');
  const reverseRouteButton = selectEl('.reverse-route');
  const customInput = selectEl('.custom');
  const fuelInput = selectEl('.fuel-input');
  const fuelUnitButton = selectEl('.fuel-unit');
  const fuelHint = selectEl('.fuel-hint');
  const refreshLoaderButton = selectEl('.refresh-loader');
  const themeToggleButton = selectEl('.theme-toggle');
  const closeButton = selectEl('.close');
  const panelBox = selectEl('.box');
  const previewButton = selectEl('.preview');
  const cancelScanButton = selectEl('.cancel-scan');
  const scanProgressBar = selectEl('.scan-progress');
  const scanProgressFill = selectEl('.scan-progress-fill');
  const stepsBar = selectEl('.steps');
  const statusEl = selectEl('.status');
  const successCard = selectEl('.success-card');
  const successRoute = selectEl('.success-route');
  const successPax = selectEl('.success-pax');
  const successWeight = selectEl('.success-weight');
  const successContracts = selectEl('.success-contracts');
  const successBarFill = selectEl('.success-bar-fill');
  const successWarn = selectEl('.success-warn');
  const refreshPilopsButton = selectEl('.refresh-pilops');
  const applyButton = selectEl('.apply');

  const formatNumber = (value) =>
    Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });

  function unitLabel(unit = fuelUnit) {
    return unit === 'KG' ? 'kg' : 'lbs';
  }

  function toDisplayWeight(pounds, unit = fuelUnit) {
    return unit === 'KG' ? pounds * KG_PER_LB : pounds;
  }

  function formatWeight(pounds, unit = fuelUnit) {
    return \`\${formatNumber(toDisplayWeight(pounds, unit))} \${unitLabel(unit)}\`;
  }

  class ScanCancelledError extends Error {
    constructor() {
      super('Route scan cancelled.');
      this.name = 'ScanCancelledError';
    }
  }

  function cancelableDelay(ms, scanControl) {
    return new Promise((resolve, reject) => {
      if (scanControl.cancelled) {
        reject(new ScanCancelledError());
        return;
      }
      const timer = setTimeout(() => {
        scanControl.onCancel = null;
        resolve();
      }, ms);
      scanControl.onCancel = () => {
        clearTimeout(timer);
        scanControl.onCancel = null;
        reject(new ScanCancelledError());
      };
    });
  }

  function setScanProgress(fraction) {
    if (fraction === null) {
      scanProgressBar.hidden = true;
      scanProgressFill.style.width = '0%';
      return;
    }
    scanProgressBar.hidden = false;
    const clamped = Math.max(4, Math.min(100, Math.round(fraction * 100)));
    scanProgressFill.style.width = \`\${clamped}%\`;
  }

  function createElement(tag, className, textContent) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (textContent !== undefined) {
      element.textContent = textContent;
    }
    return element;
  }

  const SUN_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const MOON_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  function getSafeRouteColor(color) {
    const cleaned = String(color || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(cleaned) ? cleaned : '';
  }

  function renderLoadSuccessCard(verifiedState) {
    lastVerifiedLoadState = verifiedState;
    lastPreviewRender = null;
    const totalWeight = verifiedState.fuel + verifiedState.weight;
    const weightPct =
      verifiedState.capacity > 0 ? Math.min(100, Math.max(0, (100 * totalWeight) / verifiedState.capacity)) : 0;
    const overCapacity =
      totalWeight > verifiedState.capacity + FLOAT_TOLERANCE ||
      verifiedState.seats > verifiedState.seatLimit;

    const reg = verifiedState.flight?.aircraft?.registration || detectedRegistration || '';
    const fromCode = verifiedState.flight?.from || currentOrigin || '';
    const toCode = verifiedState.flight?.to || currentDestination || '';
    const legLabel = fromCode && toCode ? \`\${fromCode} → \${toCode}\` : fromCode;
    successRoute.textContent = [reg, legLabel].filter(Boolean).join(' · ') || 'All contracts loaded onboard';

    successPax.textContent = \`\${verifiedState.seats} / \${verifiedState.seatLimit}\`;
    successWeight.textContent = \`\${formatNumber(weightPct)}%\`;
    successWeight.title = \`\${formatNumber(toDisplayWeight(totalWeight))} / \${formatWeight(verifiedState.capacity)}\`;
    successContracts.textContent = \`\${verifiedState.loaded.length} onboard\`;
    successBarFill.style.width = \`\${weightPct}%\`;
    successBarFill.classList.toggle('over', overCapacity);

    if (overCapacity) {
      successWarn.hidden = false;
      successWarn.textContent = 'Warning: live capacity exceeded. Inspect manually in Pilops.';
    } else {
      successWarn.hidden = true;
      successWarn.textContent = '';
    }

    stepsBar.hidden = true;
    setupInputsContainer.hidden = true;
    collapsedInputsBar.hidden = true;
    previewRouteBanner.hidden = true;
    selectEl('.results').hidden = true;
    statusEl.hidden = true;
    selectEl('.approval').hidden = true;
    footerEl.hidden = true;
    successCard.hidden = false;
  }

  function clearStatus() {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.dataset.tone = 'info';
  }

  function setStatus(text, options = {}) {
    lastVerifiedLoadState = null;
    successCard.hidden = true;
    stepsBar.hidden = false;
    if (!text) {
      clearStatus();
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = text;
    if (options.success) {
      statusEl.dataset.tone = 'success';
    } else if (text.startsWith('Stopped:') || text.startsWith('Error:')) {
      statusEl.dataset.tone = 'error';
    } else if (
      text.startsWith('Paused:') ||
      text.includes('expired') ||
      text.includes('cancelled')
    ) {
      statusEl.dataset.tone = 'warning';
    } else {
      statusEl.dataset.tone = 'info';
    }
  }

  let isBusy = false;
  let isScanning = false;
  let isLoadingNetwork = false;
  let isRefreshingLoader = false;
  let isInputsCollapsed = false;
  let activeScan = null;
  let activePlan = null;
  let lastPreviewRender = null;
  let lastVerifiedLoadState = null;
  let isTabUncertain = false;
  let routeCache = null;
  let routeCacheTimestamp = 0;
  let fuelUnit = 'KG';
  let currentOrigin = null;
  let currentDestination = null;
  let detectedRegistration = '';
  let detectedAircraftLabel = '';
  let detectedAircraftTokens = [];
  let detectedFuelLbs = null;
  let detectedMaxFuelLbs = null;
  let nonDeatAircraftWarning = null;
  let savedRoutesByRegistration = {};
  let panelPosition = null;
  let lastObservedPathname = location.pathname;
  let lastAutoRefreshAt = 0;
  let isConnected = null;
  let filterRevision = 0;
  let detectionRequestCounter = 0;
  let networkLoadError = '';
  let liveNetwork = {
    airportsByIcao: new Map(),
    allAirportsByIcao: new Map(),
    allRoutes: [CUSTOM_ROUTE_OPTION],
    routesById: new Map([['custom', CUSTOM_ROUTE_OPTION]]),
    restrictedPairs: new Map(),
    multiStopCount: 0,
    directCount: 0,
    updatedAt: null,
  };

  async function sendExtensionMessage(payload) {
    const response = await chrome.runtime.sendMessage(payload);
    if (!response || !response.ok) {
      const error = new Error(response?.error || 'Extension unavailable; refresh the page.');
      if (response?.code) {
        error.code = response.code;
      }
      if (response?.details) {
        error.details = response.details;
      }
      throw error;
    }
    return response.data;
  }

  function callPilopsApi(path, body) {
    return sendExtensionMessage({
      type: 'API',
      method: body === undefined ? 'GET' : 'POST',
      path,
      ...(body === undefined ? {} : { body }),
    });
  }

  async function fetchRoutes(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && routeCache && now - routeCacheTimestamp < ROUTE_CACHE_TTL_MS) {
      return routeCache;
    }
    routeCache = await sendExtensionMessage({ type: 'ROUTES', force: forceRefresh });
    routeCacheTimestamp = now;
    return routeCache;
  }

  function getAirportName(icao) {
    const code = String(icao || '').trim().toUpperCase();
    if (!code) {
      return '';
    }
    const info =
      liveNetwork.airportsByIcao.get(code) || liveNetwork.allAirportsByIcao?.get(code) || null;
    if (!info) {
      return '';
    }
    return info.name || info.city || '';
  }

  function formatAirportWithCity(icao) {
    const code = String(icao || '').trim().toUpperCase();
    const name = getAirportName(code);
    return name ? \`\${code} (\${name})\` : code;
  }

  function getAirportTooltip(icao) {
    const code = String(icao || '').trim().toUpperCase();
    const info =
      liveNetwork.airportsByIcao.get(code) || liveNetwork.allAirportsByIcao?.get(code) || null;
    const name = getAirportName(code);
    const parts = [code];
    if (name) {
      parts.push(name);
    }
    if (info?.city && info.city.toLowerCase() !== name.toLowerCase()) {
      parts.push(info.city);
    }
    if (info?.continent) {
      parts.push(\`(\${info.continent})\`);
    }
    if (info?.isHub) {
      parts.push('· Hub');
    }
    return parts.join(' ');
  }

  function getOrderedAirportsForRoute(route, origin) {
    if (!route || !Array.isArray(route.airports)) {
      return null;
    }
    if (route.kind === 'cycle' && origin) {
      const idx = route.airports.indexOf(origin);
      if (idx > 0) {
        return [...route.airports.slice(idx), ...route.airports.slice(0, idx)];
      }
    }
    return [...route.airports];
  }

  function normalizeRegistrationKey(registration) {
    return String(registration || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  function registrationListIncludes(registrations, candidate) {
    if (!Array.isArray(registrations) || registrations.length === 0) {
      return false;
    }
    const candidateKey = normalizeRegistrationKey(candidate);
    if (!candidateKey) {
      return false;
    }
    return registrations.some((reg) => normalizeRegistrationKey(reg) === candidateKey);
  }

  function isRegistrationAllowedForRoute(route, registration) {
    if (!route || !Array.isArray(route.registrations) || route.registrations.length === 0) {
      return true;
    }
    return registrationListIncludes(route.registrations, registration);
  }

  function getRegistrationBlockMessage(selectedRoute, itinerary, flightRegistration) {
    const normalizedReg = String(flightRegistration || '').trim().toUpperCase();

    if (selectedRoute && selectedRoute.id !== 'custom') {
      if (Array.isArray(selectedRoute.registrations) && selectedRoute.registrations.length > 0) {
        if (!normalizeRegistrationKey(normalizedReg)) {
          return \`This route is assigned to \${selectedRoute.registrations.join(', ')} only. Could not verify your aircraft registration.\`;
        }
        if (!registrationListIncludes(selectedRoute.registrations, normalizedReg)) {
          return \`This route is assigned to \${selectedRoute.registrations.join(', ')} only. Your current aircraft is \${normalizedReg}.\`;
        }
      }
      return null;
    }

    if (Array.isArray(itinerary) && itinerary.length >= 2 && liveNetwork.restrictedPairs) {
      const originIdx = currentOrigin ? itinerary.indexOf(currentOrigin) : -1;
      const startIdx = originIdx >= 0 && originIdx < itinerary.length - 1 ? originIdx : 0;
      for (let i = startIdx; i < itinerary.length - 1; i++) {
        const from = itinerary[i];
        const to = itinerary[i + 1];
        const pairKey = [from, to].sort().join('|');
        const allowedRegs = liveNetwork.restrictedPairs.get(pairKey);
        if (allowedRegs && allowedRegs.length > 0) {
          if (!registrationListIncludes(allowedRegs, normalizedReg)) {
            return \`Leg \${from} -> \${to} is assigned to \${allowedRegs.join(', ')} only. Your current aircraft is \${normalizedReg || 'unknown'}.\`;
          }
        }
      }
    }

    return null;
  }

  function getSelectedItinerary() {
    const key = routeSelect.value;
    const selected = liveNetwork.routesById.get(key);

    if (selected && Array.isArray(selected.airports)) {
      return getOrderedAirportsForRoute(selected, currentOrigin);
    }

    const airports = String(customInput.value || '')
      .toUpperCase()
      .split(/[\\s,>+→-]+/)
      .filter(Boolean);

    if (airports.length < 2) {
      throw new Error('Enter at least two ICAO airport codes for a custom route.');
    }
    if (new Set(airports).size !== airports.length) {
      throw new Error('Each airport can appear only once in a route.');
    }
    if (airports.some((code) => !/^[A-Z]{4}$/.test(code))) {
      throw new Error('Use four-letter ICAO airport codes, for example KSAN CYUL LOWW.');
    }

    return airports;
  }

  function getReverseRouteOption(key) {
    const selected = liveNetwork.routesById.get(key);
    if (!selected || !selected.reverseId) {
      return null;
    }
    return liveNetwork.routesById.get(selected.reverseId) || null;
  }

  function canReverseCurrentRoute() {
    if (routeSelect.value === 'custom') {
      const codes = String(customInput.value || '')
        .toUpperCase()
        .split(/[\\s,>+→-]+/)
        .filter(Boolean);
      return codes.length >= 2;
    }
    return Boolean(getReverseRouteOption(routeSelect.value));
  }

  function isOriginDepartureStop(route, origin) {
    if (!origin || !route || !Array.isArray(route.airports)) {
      return false;
    }
    const idx = route.airports.indexOf(origin);
    if (idx < 0) {
      return false;
    }
    return route.kind === 'cycle' || idx < route.airports.length - 1;
  }

  function pickBestRouteKey(options, origin, destination) {
    const candidates = options.filter(
      (option) => option.id !== 'custom' && Array.isArray(option.airports)
    );
    if (candidates.length === 0) {
      return null;
    }

    if (origin) {
      if (destination) {
        const exactMatches = candidates.filter((option) => {
          const ordered = getOrderedAirportsForRoute(option, origin);
          const idx = ordered.indexOf(origin);
          return idx >= 0 && ordered[idx + 1] === destination;
        });
        const exactMulti = exactMatches.find((option) => option.kind !== 'direct');
        if (exactMulti) {
          return exactMulti.id;
        }
        if (exactMatches.length > 0) {
          return exactMatches[0].id;
        }
      }

      const validDepartures = candidates.filter((option) => isOriginDepartureStop(option, origin));
      const multiDeparture = validDepartures.find((option) => option.kind !== 'direct');
      if (multiDeparture) {
        return multiDeparture.id;
      }
      if (validDepartures.length > 0) {
        return validDepartures[0].id;
      }
    }

    const firstMulti = candidates.find((option) => option.kind !== 'direct');
    return (firstMulti || candidates[0]).id;
  }

  function getRouteIdsForItinerary(routes, itinerary, origin) {
    const currentIndex = itinerary.indexOf(origin);
    if (currentIndex < 0) {
      return [];
    }
    const visitedAirports = new Set(itinerary.slice(0, currentIndex + 1));
    const upcomingAirports = new Set(itinerary.slice(currentIndex + 1));

    return routes
      .filter(
        (route) =>
          visitedAirports.has(route.origin.locationIcao) &&
          upcomingAirports.has(route.destination.locationIcao)
      )
      .map((route) => route.id);
  }

  function calculateFuelBudgetLbs(currentFuelLbs, rawInput, unit) {
    if (String(rawInput).trim() === '') {
      return currentFuelLbs;
    }
    const parsed = Number(rawInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error('Enter a valid non-negative total fuel amount.');
    }
    const desiredLbs = unit === 'KG' ? parsed / KG_PER_LB : parsed;
    return Math.max(currentFuelLbs, desiredLbs);
  }

  function getMaxTankFuelLbs(flightState) {
    if (!MAX_FUEL_API_FIELD) {
      return null;
    }
    const rawValue = flightState.flight.aircraft.type[MAX_FUEL_API_FIELD];
    const parsed = Number(rawValue);
    if (rawValue == null || !Number.isFinite(parsed) || parsed <= 0) {
      throw new Error('Cannot verify aircraft fuel capacity. Refresh Pilops and try again.');
    }
    return parsed;
  }

  function validatePlannedLoad(flightState, plannedFuelLbs, unit) {
    const displayWeight = (lbs) => formatWeight(lbs, unit);

    const tankCapacity = getMaxTankFuelLbs(flightState);
    if (tankCapacity !== null && plannedFuelLbs > tankCapacity + FLOAT_TOLERANCE) {
      throw new Error(
        'Error: planned fuel exceeds tank capacity\\n' +
          \`Planned total fuel: \${displayWeight(plannedFuelLbs)} · Tank limit: \${displayWeight(tankCapacity)}. Reduce total fuel.\`
      );
    }

    const totalWeight = plannedFuelLbs + flightState.weight;
    if (totalWeight > flightState.capacity + FLOAT_TOLERANCE) {
      throw new Error(
        'Error: total aircraft weight exceeds limit\\n' +
          \`Planned fuel: \${displayWeight(plannedFuelLbs)} · Existing load: \${displayWeight(flightState.weight)}.\\n\` +
          \`Combined: \${displayWeight(totalWeight)} · Limit: \${displayWeight(flightState.capacity)} (over by \${displayWeight(totalWeight - flightState.capacity)}).\\n\` +
          'Reduce planned fuel or unload contracts, then calculate again.'
      );
    }

    if (flightState.seats > flightState.seatLimit) {
      throw new Error('Error: existing passengers exceed the seat limit.');
    }
  }

  function updateAircraftSummaryBar() {
    if (detectedAircraftLabel || detectedRegistration) {
      aircraftTypeValue.textContent = detectedAircraftLabel || 'DEAT Aircraft';
      aircraftTypeValue.title = detectedAircraftLabel || 'DEAT Aircraft';
      aircraftRegValue.textContent = detectedRegistration || '—';
      aircraftRegValue.title = detectedRegistration || '';
    } else {
      aircraftTypeValue.textContent = isLoadingNetwork ? 'Syncing...' : 'No active flight';
      aircraftTypeValue.title = '';
      aircraftRegValue.textContent = '—';
      aircraftRegValue.title = '';
    }

    if (currentOrigin) {
      const airportName = getAirportName(currentOrigin);
      airportNameValue.textContent = airportName || currentOrigin;
      airportNameValue.title = getAirportTooltip(currentOrigin);
      airportIcaoValue.textContent = currentOrigin;
      airportIcaoValue.title = getAirportTooltip(currentOrigin);
    } else {
      airportNameValue.textContent = isLoadingNetwork ? 'Syncing...' : 'No airport';
      airportNameValue.title = '';
      airportIcaoValue.textContent = '—';
      airportIcaoValue.title = '';
    }
  }

  function updateFuelHint() {
    fuelHint.classList.remove('warn');

    if (detectedFuelLbs === null) {
      fuelHint.textContent =
        'Enter total fuel you plan to depart with, or leave blank to use onboard fuel.';
      return;
    }

    const raw = String(fuelInput.value || '').trim();
    const parts = [\`Onboard: \${formatWeight(detectedFuelLbs)}\`];
    if (detectedMaxFuelLbs !== null) {
      parts.push(\`Max tank: \${formatWeight(detectedMaxFuelLbs)}\`);
    }

    if (raw !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        const enteredLbs = fuelUnit === 'KG' ? parsed / KG_PER_LB : parsed;
        if (detectedMaxFuelLbs !== null && enteredLbs > detectedMaxFuelLbs + FLOAT_TOLERANCE) {
          fuelHint.classList.add('warn');
          fuelHint.textContent = \`\${parts.join(' · ')} — exceeds max tank capacity.\`;
          return;
        }
        if (enteredLbs < detectedFuelLbs - FLOAT_TOLERANCE) {
          fuelHint.classList.add('warn');
          fuelHint.textContent = \`\${parts.join(' · ')} — below onboard fuel, so planner will keep \${formatWeight(detectedFuelLbs)}.\`;
          return;
        }
        const extraLbs = Math.max(0, enteredLbs - detectedFuelLbs);
        fuelHint.textContent = \`\${parts.join(' · ')} · Extra allowance: +\${formatWeight(extraLbs)}\`;
        return;
      }
    }

    fuelHint.textContent = \`\${parts.join(' · ')} — leave blank to use onboard fuel.\`;
  }

  function invalidatePreview() {
    activePlan = null;
    lastPreviewRender = null;
    lastVerifiedLoadState = null;
    isInputsCollapsed = false;
    applyButton.disabled = true;
    applyButton.hidden = false;
    applyButton.classList.remove('expired');
    successCard.hidden = true;
    stepsBar.hidden = false;
    clearStatus();
    previewRouteBanner.hidden = true;
    setupInputsContainer.hidden = false;
    collapsedInputsBar.hidden = true;
    selectEl('.approval').hidden = true;
    selectEl('.results').hidden = true;
    selectEl('.step-route').classList.add('active');
    selectEl('.step-preview').classList.remove('active');
  }

  function saveRoutePreferenceForAircraft() {
    const regKey = normalizeRegistrationKey(detectedRegistration);
    if (!regKey) {
      return;
    }
    const routeId = routeSelect.value;
    if (!routeId) {
      return;
    }
    const customText = routeId === 'custom' ? String(customInput.value || '').trim().toUpperCase() : '';
    savedRoutesByRegistration = {
      ...savedRoutesByRegistration,
      [regKey]: { routeId, customText },
    };
    chrome.storage.local.set({ savedRoutesByRegistration }).catch(() => {});
  }

  function resolveSavedRouteForCurrentAircraft() {
    const regKey = normalizeRegistrationKey(detectedRegistration);
    if (!regKey) {
      return null;
    }
    const saved = savedRoutesByRegistration[regKey];
    if (!saved || typeof saved !== 'object' || !saved.routeId) {
      return null;
    }

    if (saved.routeId === 'custom') {
      if (!saved.customText) {
        return null;
      }
      const codes = saved.customText.split(/[\\s,>+→-]+/).filter(Boolean);
      if (codes.length < 2) {
        return null;
      }
      if (!currentOrigin || codes.indexOf(currentOrigin) >= 0) {
        if (!customInput.value.trim()) {
          customInput.value = saved.customText;
        }
        return { routeId: 'custom', ensureRoute: null };
      }
      return null;
    }

    const savedRoute = liveNetwork.routesById.get(saved.routeId);
    if (!savedRoute || !isRegistrationAllowedForRoute(savedRoute, detectedRegistration)) {
      return null;
    }

    if (!currentOrigin) {
      return { routeId: savedRoute.id, ensureRoute: savedRoute };
    }

    if (isOriginDepartureStop(savedRoute, currentOrigin)) {
      return { routeId: savedRoute.id, ensureRoute: savedRoute };
    }

    const order = getOrderedAirportsForRoute(savedRoute, currentOrigin);
    if (order && order[order.length - 1] === currentOrigin) {
      const reversed = getReverseRouteOption(savedRoute.id);
      if (
        reversed &&
        isRegistrationAllowedForRoute(reversed, detectedRegistration) &&
        isOriginDepartureStop(reversed, currentOrigin)
      ) {
        return { routeId: reversed.id, ensureRoute: reversed };
      }
    }

    return null;
  }

  function updateCollapsedInputsBar(previewData) {
    if (!previewData) {
      collapsedInputsBar.hidden = true;
      setupInputsContainer.hidden = false;
      return;
    }
    const { flightState, itinerary, plannedFuelLbs } = previewData;
    const selectedRoute = liveNetwork.routesById.get(routeSelect.value) || CUSTOM_ROUTE_OPTION;
    const safeColor = getSafeRouteColor(selectedRoute.color);

    collapsedColorDot.hidden = !safeColor;
    if (safeColor) {
      collapsedColorDot.style.backgroundColor = safeColor;
    }

    const origin = flightState.flight.from;
    const originIdx = itinerary.indexOf(origin);
    const nextStop = originIdx >= 0 ? itinerary[originIdx + 1] : itinerary[1];
    const remainingHops = originIdx >= 0 ? itinerary.length - originIdx - 1 : itinerary.length - 1;
    const hopsTag = remainingHops > 1 ? \` (+\${remainingHops - 1})\` : '';

    collapsedInputsText.replaceChildren();
    collapsedInputsText.append(
      createElement('strong', '', \`\${origin} → \${nextStop || ''}\${hopsTag}\`),
      document.createTextNode(\` · \${formatWeight(plannedFuelLbs)} fuel\`)
    );

    setupInputsContainer.hidden = isInputsCollapsed;
    collapsedInputsBar.hidden = !isInputsCollapsed;
  }

  const STATUS_PIN_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
  const FLIGHT_ARROW_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>';
  const PAX_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const CARGO_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>';
  const FUEL_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 22h12"/><path d="M4 9h10"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/></svg>';
  const SCALE_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></svg>';
  const COINS_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/></svg>';

  function createStopChip(airport, role) {
    const classNames = ['stop'];
    if (role) {
      classNames.push(role);
    }
    const badge = createElement('span', classNames.join(' '));
    badge.append(createElement('span', 'stop-icao', airport));
    const airportName = getAirportName(airport);
    if (airportName) {
      badge.append(createElement('span', 'stop-name', airportName));
    }
    badge.title = role === 'next' ? \`Next leg destination: \${getAirportTooltip(airport)}\` : getAirportTooltip(airport);
    return badge;
  }

  function renderItineraryStops(container, stops, activeOriginIndex) {
    container.replaceChildren();
    const hasActiveLeg = activeOriginIndex >= 0 && activeOriginIndex < stops.length - 1;
    container.classList.toggle('has-active-leg', hasActiveLeg);
    for (let index = 0; index < stops.length; index += 1) {
      if (index > 0) {
        container.append(createElement('span', 'arrow', '→'));
      }
      if (hasActiveLeg && index === activeOriginIndex) {
        const legGroup = createElement('span', 'active-leg-group');
        legGroup.title = \`Next leg: \${stops[index]} → \${stops[index + 1]}\`;
        const caption = createElement('span', 'active-leg-caption', 'NEXT');
        const activeArrow = createElement('span', 'arrow active-leg');
        activeArrow.innerHTML = FLIGHT_ARROW_SVG;
        legGroup.append(
          caption,
          createStopChip(stops[index], 'current'),
          activeArrow,
          createStopChip(stops[index + 1], 'next')
        );
        container.append(legGroup);
        index += 1;
        continue;
      }
      let role = '';
      if (activeOriginIndex >= 0 && index < activeOriginIndex) {
        role = 'past';
      } else if (index === activeOriginIndex) {
        role = 'current';
      }
      container.append(createStopChip(stops[index], role));
    }
  }

  function createLoadDestItem(icao, includeName = true) {
    const item = createElement('span', 'load-dest-item');
    item.title = getAirportTooltip(icao);
    item.append(createElement('span', 'load-dest-icao', icao));
    if (includeName) {
      const name = getAirportName(icao);
      if (name) {
        item.append(createElement('span', 'load-dest-name', name));
      }
    }
    return item;
  }

  function createLoadsVisual(nextStop, upcomingStops) {
    const wrap = createElement('div', 'loads-visual');

    const paxRow = createElement('div', 'load-target-row pax');
    const paxIcon = createElement('span', 'load-target-icon');
    paxIcon.innerHTML = PAX_ICON_SVG;
    const paxBody = createElement('div', 'load-target-body');
    const paxDests = createElement('span', 'load-dest-list');
    paxDests.append(createLoadDestItem(nextStop, true));
    paxBody.append(createElement('span', 'load-type-label', 'PAX'), paxDests);
    paxRow.append(paxIcon, paxBody);

    const cargoRow = createElement('div', 'load-target-row cargo');
    const cargoIcon = createElement('span', 'load-target-icon');
    cargoIcon.innerHTML = CARGO_ICON_SVG;
    const cargoBody = createElement('div', 'load-target-body');
    const cargoDests = createElement('span', 'load-dest-list');
    upcomingStops.forEach((icao, idx) => {
      if (idx > 0) {
        cargoDests.append(createElement('span', 'load-dest-sep', '·'));
      }
      cargoDests.append(createLoadDestItem(icao, upcomingStops.length <= 2));
    });
    cargoBody.append(createElement('span', 'load-type-label', 'CARGO'), cargoDests);
    cargoRow.append(cargoIcon, cargoBody);

    wrap.append(paxRow, cargoRow);
    return wrap;
  }

  function renderRouteStrip() {
    const strip = selectEl('.route-strip');
    strip.replaceChildren();

    const selectedRoute = liveNetwork.routesById.get(routeSelect.value) || CUSTOM_ROUTE_OPTION;
    const safeColor = getSafeRouteColor(selectedRoute.color);
    routeFieldDot.hidden = !safeColor;
    if (safeColor) {
      routeFieldDot.style.backgroundColor = safeColor;
      strip.classList.add('has-color');
      strip.style.setProperty('--route-accent', safeColor);
    } else {
      strip.classList.remove('has-color');
      strip.style.removeProperty('--route-accent');
    }

    routeSummaryEl.replaceChildren();
    routeSummaryEl.classList.remove('blocked', 'has-box');
    destMismatchEl.hidden = true;
    destMismatchActions.hidden = true;

    let order;
    try {
      order = getSelectedItinerary();
    } catch {
      strip.hidden = true;
      routeSummaryEl.classList.add('has-box');
      routeSummaryEl.textContent = 'Enter at least two unique 4-letter ICAO codes.';
      return;
    }

    const currentIndex = order.indexOf(currentOrigin);
    const hasValidNextLeg = currentIndex >= 0 && currentIndex < order.length - 1;
    strip.hidden = false;
    renderItineraryStops(strip, order, currentIndex);

    const regBlock = detectedRegistration
      ? getRegistrationBlockMessage(selectedRoute, order, detectedRegistration)
      : null;

    if (regBlock) {
      routeSummaryEl.classList.add('blocked');
      routeSummaryEl.textContent = \`\${regBlock} Loading is disabled for this route.\`;
      return;
    }

    if (hasValidNextLeg) {
      const nextStop = order[currentIndex + 1];
      const upcomingStops = order.slice(currentIndex + 1);
      routeSummaryEl.append(createLoadsVisual(nextStop, upcomingStops));

      if (currentDestination && currentDestination !== nextStop) {
        let reverseFixes = false;
        if (selectedRoute.id === 'custom') {
          const revOrder = [...order].reverse();
          const revIdx = revOrder.indexOf(currentOrigin);
          reverseFixes = revIdx >= 0 && revOrder[revIdx + 1] === currentDestination;
        } else {
          const revRoute = getReverseRouteOption(selectedRoute.id);
          if (revRoute) {
            const revOrder = getOrderedAirportsForRoute(revRoute, currentOrigin);
            const revIdx = revOrder ? revOrder.indexOf(currentOrigin) : -1;
            reverseFixes = revIdx >= 0 && revOrder[revIdx + 1] === currentDestination;
          }
        }

        destMismatchEl.hidden = false;
        destMismatchBody.textContent = reverseFixes
          ? \`Pilops destination is \${formatAirportWithCity(currentDestination)}, while this direction goes to \${formatAirportWithCity(nextStop)}.\`
          : \`Pilops destination is \${formatAirportWithCity(currentDestination)}, next stop is \${formatAirportWithCity(nextStop)}.\`;
        destMismatchActions.hidden = !reverseFixes;
      }
    } else if (currentOrigin && currentIndex === order.length - 1) {
      routeSummaryEl.classList.add('has-box');
      const statusBar = createElement('div', 'route-status-bar');
      const main = createElement('div', 'route-status-main');
      main.innerHTML = STATUS_PIN_SVG;
      main.append(createElement('span', '', \`End of route · \${formatAirportWithCity(currentOrigin)}\`));
      statusBar.append(main);
      if (canReverseCurrentRoute()) {
        const revBtn = createElement('button', 'link-btn', '⇄ Reverse');
        revBtn.type = 'button';
        revBtn.disabled = isBusy || isRefreshingLoader;
        revBtn.addEventListener('click', reverseActiveRoute);
        statusBar.append(revBtn);
      }
      routeSummaryEl.append(statusBar);
    } else if (currentOrigin) {
      routeSummaryEl.classList.add('has-box');
      const statusBar = createElement('div', 'route-status-bar');
      const main = createElement('div', 'route-status-main');
      main.innerHTML = STATUS_PIN_SVG;
      main.append(createElement('span', '', \`\${formatAirportWithCity(currentOrigin)} not on this route\`));
      statusBar.append(main);
      routeSummaryEl.append(statusBar);
    } else if (order.length >= 2) {
      routeSummaryEl.append(createLoadsVisual(order[1], order.slice(1)));
    }
  }

  function syncPanelMode() {
    const showSetup = isConnected === false;
    const showNonDeat = Boolean(isConnected === true && nonDeatAircraftWarning);

    setupCard.hidden = !showSetup;
    nonDeatCard.hidden = !showNonDeat;
    plannerBody.hidden = showSetup || showNonDeat;
    footerEl.hidden = showNonDeat || Boolean(lastVerifiedLoadState);
    refreshLoaderButton.hidden = showSetup;

    if (showNonDeat) {
      const reg = nonDeatAircraftWarning?.registration || '';
      const company = nonDeatAircraftWarning?.companyName || '';
      const aircraftParts = [reg, company].filter(Boolean);
      nonDeatMeta.hidden = false;
      nonDeatMeta.textContent =
        aircraftParts.length > 0
          ? \`Current flight aircraft: \${aircraftParts.join(' · ')}. Switch to a DEAT Airlines aircraft in Pilops, then click Refresh.\`
          : 'Switch to a DEAT Airlines aircraft in Pilops, then click Refresh.';
    } else {
      nonDeatMeta.hidden = true;
      nonDeatMeta.textContent = '';
    }
  }

  function syncControlStates() {
    const customSelected = routeSelect.value === 'custom';
    const isExpired = activePlan ? Date.now() - activePlan.created >= PREVIEW_TTL_MS : false;
    const hasWarnings = Boolean(activePlan && activePlan.warnings.length > 0);

    let currentRegBlock = null;
    if (detectedRegistration) {
      try {
        const selectedRoute = liveNetwork.routesById.get(routeSelect.value) || CUSTOM_ROUTE_OPTION;
        const order = getSelectedItinerary();
        currentRegBlock = getRegistrationBlockMessage(selectedRoute, order, detectedRegistration);
      } catch {
        currentRegBlock = null;
      }
    }

    const canApprove = Boolean(
      !isBusy && activePlan && !hasWarnings && !isExpired && !currentRegBlock
    );
    const canRecalculateFromBottom = Boolean(
      !isBusy && !isTabUncertain && activePlan && isExpired && !currentRegBlock
    );

    customInput.style.display = customSelected ? 'block' : 'none';
    previewButton.disabled = isBusy || isRefreshingLoader || isTabUncertain || Boolean(currentRegBlock);
    cancelScanButton.hidden = !isScanning;
    cancelScanButton.disabled = !isScanning || Boolean(activeScan && activeScan.cancelled);
    routeSelect.disabled = isBusy || isRefreshingLoader;
    reverseRouteButton.disabled = isBusy || isRefreshingLoader || !canReverseCurrentRoute();
    destMismatchFixButton.disabled = isBusy || isRefreshingLoader;
    expandInputsButton.disabled = isBusy;
    refreshLoaderButton.disabled = isBusy || isRefreshingLoader;
    refreshLoaderButton.classList.toggle('spinning', isRefreshingLoader);
    refreshLoaderButton.title = isRefreshingLoader
      ? 'Refreshing loader...'
      : 'Refresh flight, fuel & live DEAT routes';
    nonDeatRefreshButton.disabled = isBusy || isRefreshingLoader;
    nonDeatRefreshButton.textContent = isRefreshingLoader ? 'Checking flight...' : '↻ Refresh flight check';
    customInput.disabled = isBusy;
    closeButton.disabled = isBusy;
    fuelInput.disabled = isBusy;
    fuelUnitButton.disabled = isBusy;

    applyButton.disabled = !(canApprove || canRecalculateFromBottom);
    applyButton.classList.toggle('expired', canRecalculateFromBottom);

    if (lastPreviewRender) {
      selectEl('.step-route').classList.remove('active');
      selectEl('.step-preview').classList.add('active');
    } else {
      selectEl('.step-route').classList.add('active');
      selectEl('.step-preview').classList.remove('active');
    }

    if (isBusy) {
      applyButton.textContent = isScanning ? 'Scanning routes...' : 'Loading contracts...';
    } else if (currentRegBlock) {
      applyButton.textContent = 'Assigned to another aircraft';
    } else if (!activePlan) {
      applyButton.textContent = 'Calculate preview to enable loading';
    } else if (hasWarnings) {
      applyButton.textContent = 'Check existing contracts in Pilops first';
    } else if (isExpired) {
      applyButton.textContent = 'Recalculate preview';
    } else {
      applyButton.textContent = \`Load \${activePlan.additions.length} contracts\`;
    }

    if (lastPreviewRender && !lastVerifiedLoadState) {
      updateCollapsedInputsBar(lastPreviewRender);
    }

    syncPanelMode();
    updateAircraftSummaryBar();
    updateFuelHint();
    renderRouteStrip();
  }

  function applyPanelPosition(pos) {
    if (!pos || !Number.isFinite(pos.left) || !Number.isFinite(pos.top)) {
      panelBox.style.left = '';
      panelBox.style.top = '';
      panelBox.style.right = '';
      panelBox.style.bottom = '';
      return;
    }

    const rect = panelBox.getBoundingClientRect();
    const width = rect.width || 460;
    const height = rect.height || 360;
    const margin = 12;
    const clampedLeft = Math.max(margin, Math.min(pos.left, Math.max(margin, window.innerWidth - width - margin)));
    const clampedTop = Math.max(margin, Math.min(pos.top, Math.max(margin, window.innerHeight - height - margin)));

    panelBox.style.left = \`\${Math.round(clampedLeft)}px\`;
    panelBox.style.top = \`\${Math.round(clampedTop)}px\`;
    panelBox.style.right = 'auto';
    panelBox.style.bottom = 'auto';
  }

  let isLauncherDocked = false;
  let isSyncingDock = false;
  let dockSyncTimer = null;

  function isFlightPlanningPath(pathname = location.pathname) {
    return /^\\/[a-z]{2}(?:-[a-z]{2})?\\/app\\/activeflight(?:\\/[a-zA-Z0-9_-]+)?\\/?$/i.test(
      pathname
    );
  }

  function isVisiblePageControl(element) {
    if (!element || !element.isConnected) {
      return false;
    }
    if (host.contains(element) || dockHost.contains(element)) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width >= 20 && rect.height >= 16;
  }

  function getControlLabel(element) {
    const rawText = String(element.textContent || '')
      .replace(/\\s+/g, ' ')
      .trim();
    if (rawText) {
      return rawText;
    }
    return String(element.getAttribute('aria-label') || '')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function normalizeControlLabel(label) {
    return String(label || '')
      .normalize('NFD')
      .replace(/[\\u0300-\\u036f]/g, '');
  }

  function isInsidePagination(element) {
    const nav = element.closest('nav, [role="navigation"], .pagination, [class*="pagination" i]');
    if (nav) {
      const label = normalizeControlLabel(nav.getAttribute('aria-label')).toLowerCase();
      if (
        label.includes('pagination') ||
        label.includes('paginacao') ||
        /pagination/i.test(nav.className || '')
      ) {
        return true;
      }
    }
    const parent = element.parentElement;
    if (parent) {
      const siblingButtons = Array.from(parent.children).filter(
        (child) => child !== dockHost && child.matches('button, a, [role="button"]')
      );
      const numericCount = siblingButtons.filter((child) =>
        /^\\d+$/.test(getControlLabel(child))
      ).length;
      if (numericCount >= 2) {
        return true;
      }
    }
    return false;
  }

  function findSharedAncestor(elA, elB, maxDepth = 4) {
    const ancestorsA = [];
    let cur = elA.parentElement;
    for (let depth = 0; cur && depth < maxDepth; depth++, cur = cur.parentElement) {
      if (cur === document.body || cur === document.documentElement) {
        break;
      }
      ancestorsA.push(cur);
    }
    cur = elB.parentElement;
    for (let depth = 0; cur && depth < maxDepth; depth++, cur = cur.parentElement) {
      if (cur === document.body || cur === document.documentElement) {
        break;
      }
      if (ancestorsA.includes(cur)) {
        return cur;
      }
    }
    return null;
  }

  function findChildBranch(ancestor, descendant) {
    let cur = descendant;
    while (cur && cur.parentElement && cur.parentElement !== ancestor) {
      cur = cur.parentElement;
    }
    return cur && cur.parentElement === ancestor ? cur : null;
  }

  function findBackNextDockTarget() {
    const controls = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(
      (el) => isVisiblePageControl(el) && !isInsidePagination(el)
    );

    const backCandidates = [];
    const nextCandidates = [];
    const forwardFallbackCandidates = [];

    for (const el of controls) {
      const label = normalizeControlLabel(getControlLabel(el));
      if (/^(?:←|‹|<)?\\s*(?:back|voltar)\\s*$/i.test(label)) {
        backCandidates.push(el);
      } else if (/^\\s*(?:next|proximo|proxima|avancar|seguinte)\\s*(?:→|›|>)?$/i.test(label)) {
        nextCandidates.push(el);
      } else if (
        /^\\s*(?:continue|start flight|dispatch|finish|confirm flight|proceed|continuar|iniciar voo|despachar|finalizar|concluir|confirmar voo|prosseguir)\\s*(?:→|›|>)?$/i.test(
          label
        )
      ) {
        forwardFallbackCandidates.push(el);
      }
    }

    const pickBestPair = (backs, forwards) => {
      let best = null;
      for (const backBtn of backs) {
        const backRect = backBtn.getBoundingClientRect();
        for (const nextBtn of forwards) {
          if (backBtn === nextBtn) {
            continue;
          }
          const nextRect = nextBtn.getBoundingClientRect();
          if (Math.abs(backRect.top - nextRect.top) > 48) {
            continue;
          }
          const ancestor = findSharedAncestor(backBtn, nextBtn, 4);
          if (!ancestor) {
            continue;
          }
          const ancestorRect = ancestor.getBoundingClientRect();
          if (ancestorRect.height > 150) {
            continue;
          }
          const sameParent = backBtn.parentElement === nextBtn.parentElement;
          const score = (sameParent ? 1000 : 0) + Math.round(nextRect.top);
          if (!best || score > best.score) {
            best = { backBtn, nextBtn, ancestor, sameParent, score };
          }
        }
      }
      return best;
    };

    const matched =
      pickBestPair(backCandidates, nextCandidates) ||
      pickBestPair(backCandidates, forwardFallbackCandidates);

    if (!matched) {
      return null;
    }

    const { backBtn, nextBtn, ancestor, sameParent } = matched;
    const nextRect = nextBtn.getBoundingClientRect();
    const backRect = backBtn.getBoundingClientRect();
    const buttonHeight = Math.max(
      32,
      Math.min(46, Math.round(nextRect.height || backRect.height || 38))
    );

    if (sameParent) {
      const container = backBtn.parentElement;
      const style = getComputedStyle(container);
      const gapPx = parseFloat(style.columnGap || style.gap || '0') || 0;
      return {
        container,
        insertBeforeNode: backBtn,
        marginLeft: '0px',
        marginRight: gapPx >= 6 ? '0px' : '8px',
        buttonHeight,
      };
    }

    const backParent = backBtn.parentElement;
    if (backParent) {
      const backParentStyle = getComputedStyle(backParent);
      if (
        (backParentStyle.display === 'flex' || backParentStyle.display === 'inline-flex') &&
        !backParentStyle.flexDirection.startsWith('column')
      ) {
        const gapPx = parseFloat(backParentStyle.columnGap || backParentStyle.gap || '0') || 0;
        return {
          container: backParent,
          insertBeforeNode: backBtn,
          marginLeft: '0px',
          marginRight: gapPx >= 6 ? '0px' : '8px',
          buttonHeight,
        };
      }
    }

    const backBranch = findChildBranch(ancestor, backBtn);
    if (backBranch) {
      const ancestorStyle = getComputedStyle(ancestor);
      const gapPx = parseFloat(ancestorStyle.columnGap || ancestorStyle.gap || '0') || 0;
      return {
        container: ancestor,
        insertBeforeNode: backBranch,
        marginLeft: '0px',
        marginRight: gapPx >= 6 ? '0px' : '8px',
        buttonHeight,
      };
    }

    return null;
  }

  function syncLauncherDock() {
    if (isSyncingDock) {
      return;
    }
    isSyncingDock = true;
    try {
      const onFlightPage = isFlightPlanningPath();
      const isExpanded = panelBox.style.display === 'block';

      if (!onFlightPage) {
        isLauncherDocked = false;
        if (dockHost.parentElement !== document.documentElement) {
          document.documentElement.appendChild(dockHost);
        }
        dockHost.style.display = 'none';
        return;
      }

      const target = findBackNextDockTarget();
      if (target) {
        isLauncherDocked = true;
        launchButton.classList.add('docked');
        launchButton.classList.remove('floating');
        dockHost.style.setProperty('--dock-height', \`\${target.buttonHeight}px\`);

        const alreadyInPlace =
          dockHost.parentElement === target.container &&
          (target.insertBeforeNode
            ? dockHost.nextSibling === target.insertBeforeNode
            : dockHost.nextSibling === null);

        if (!alreadyInPlace) {
          if (target.insertBeforeNode && target.insertBeforeNode.parentNode === target.container) {
            target.container.insertBefore(dockHost, target.insertBeforeNode);
          } else {
            target.container.appendChild(dockHost);
          }
        }

        dockHost.style.position = 'static';
        dockHost.style.right = '';
        dockHost.style.bottom = '';
        dockHost.style.zIndex = '';
        dockHost.style.display = 'inline-flex';
        dockHost.style.alignItems = 'center';
        dockHost.style.flexShrink = '0';
        dockHost.style.marginLeft = target.marginLeft;
        dockHost.style.marginRight = target.marginRight;
        return;
      }

      isLauncherDocked = false;
      launchButton.classList.add('floating');
      launchButton.classList.remove('docked');
      dockHost.style.removeProperty('--dock-height');
      if (dockHost.parentElement !== document.documentElement) {
        document.documentElement.appendChild(dockHost);
      }
      dockHost.style.cssText =
        'position:fixed;right:20px;bottom:16px;z-index:2147483647;display:' +
        (isExpanded ? 'none' : 'block');
    } finally {
      isSyncingDock = false;
    }
  }

  function scheduleDockSync() {
    if (dockSyncTimer !== null) {
      return;
    }
    dockSyncTimer = setTimeout(() => {
      dockSyncTimer = null;
      syncLauncherDock();
    }, 120);
  }

  function updateHostVisibility() {
    const pathnameChanged = location.pathname !== lastObservedPathname;
    if (pathnameChanged) {
      lastObservedPathname = location.pathname;
    }

    const isFlightPlanningPage = isFlightPlanningPath();

    if (!isFlightPlanningPage) {
      host.style.display = 'none';
      syncLauncherDock();
      return;
    }

    if (host.parentElement !== document.documentElement) {
      document.documentElement.appendChild(host);
    }

    const isExpanded = panelBox.style.display === 'block';
    host.style.cssText = HOST_BASE_STYLE + 'display:' + (isExpanded ? 'block' : 'none');

    if (isExpanded && panelPosition) {
      applyPanelPosition(panelPosition);
    }

    syncLauncherDock();

    if (pathnameChanged && isExpanded && isConnected === true && !isBusy && !isRefreshingLoader) {
      lastAutoRefreshAt = Date.now();
      invalidatePreview();
      loadLiveNetworkAndFlight(false);
    }
  }

  function renderSetupGuide(status) {
    const supportsAuto = status?.supportsAutoConnect !== false;
    const autoOn = Boolean(status?.autoConnect);
    const authError = String(status?.error || '').trim();

    setupStepList.replaceChildren();

    const addStep = (badgeText, stateClass, headingText, detailText) => {
      const li = createElement('li', \`setup-step \${stateClass}\`.trim());
      const badge = createElement('span', 'setup-badge', badgeText);
      const body = createElement('div', '');
      body.append(
        createElement('strong', '', headingText),
        createElement('span', 'setup-step-detail', detailText)
      );
      li.append(badge, body);
      setupStepList.append(li);
    };

    if (!supportsAuto) {
      setupTitle.textContent = 'Connect your Pilops token';
      setupCopy.textContent = 'This build uses manual token entry:';
      addStep(
        '1',
        'active',
        'Open the DEAT extension popup',
        'Click the DEAT icon (or Chrome’s Extensions puzzle icon) in the top-right browser toolbar.'
      );
      addStep(
        '2',
        'active',
        'Paste your Pilops Bearer token',
        'Enter your token in the popup and click "Validate and save".'
      );
      setupNote.textContent = 'Once saved, this panel unlocks automatically.';
      setupRefreshButton.hidden = true;
      setupRefreshButton.classList.remove('primary');
    } else if (!autoOn) {
      setupTitle.textContent = 'Connect your Pilops session';
      setupCopy.textContent = 'Follow these 3 quick steps once to connect automatically:';
      addStep(
        '1',
        'active',
        'Open the DEAT Loader popup',
        'Click the DEAT icon (or Chrome’s Extensions puzzle icon → DEAT Loader) in the top-right toolbar.'
      );
      addStep(
        '2',
        'active',
        'Check "Automatically connect to my Pilops session"',
        'Turn on the checkbox at the top of the popup — no manual token copying needed.'
      );
      addStep(
        '3',
        '',
        'Refresh this Pilops page',
        'Reload Pilops once so DEAT Loader can pick up your active session.'
      );
      setupNote.textContent =
        'This guide updates live as soon as you check the box in the toolbar popup.';
      setupRefreshButton.hidden = false;
      setupRefreshButton.textContent = 'Refresh Pilops';
      setupRefreshButton.classList.remove('primary');
    } else {
      setupTitle.textContent = 'Almost ready — refresh Pilops to connect';
      setupCopy.textContent =
        'Automatic connect is turned on! Reload this page once to fetch your session:';
      addStep('✓', 'done', 'Extension popup opened', 'Toolbar setup complete.');
      addStep(
        '✓',
        'done',
        'Automatic connect enabled',
        'DEAT Loader is ready to detect your Pilops session.'
      );
      addStep(
        '3',
        'active',
        'Click "Refresh Pilops now" below',
        'Reloading lets Pilops send a normal request so DEAT Loader connects automatically.'
      );
      setupNote.textContent =
        'Make sure you are signed in to your DEAT Airlines account on Pilops before refreshing.';
      setupRefreshButton.hidden = false;
      setupRefreshButton.textContent = 'Refresh Pilops now';
      setupRefreshButton.classList.add('primary');
    }

    if (authError) {
      setupError.hidden = false;
      setupError.textContent = \`Last connection error: \${authError}\`;
    } else {
      setupError.hidden = true;
      setupError.textContent = '';
    }
  }

  async function refreshConnectionIndicator(options = {}) {
    const indicator = selectEl('.connection');
    try {
      const status = await sendExtensionMessage({ type: 'TOKEN_STATUS' });
      const isNowConnected = Boolean(status.configured);
      indicator.textContent = isNowConnected
        ? '● Connected to Pilops' + (status.source === 'automatic' ? ' · automatic' : '')
        : status.autoConnect
          ? '○ Waiting for Pilops refresh'
          : '○ Not connected';
      indicator.classList.toggle('good', isNowConnected);

      if (isNowConnected) {
        setLaunchButtonState('');
      } else if (status.autoConnect) {
        setLaunchButtonState('Refresh');
      } else {
        setLaunchButtonState('Connect');
      }

      if (!isNowConnected) {
        nonDeatAircraftWarning = null;
        renderSetupGuide(status);
      }

      const justConnected = isConnected !== true && isNowConnected;
      isConnected = isNowConnected;
      syncPanelMode();

      if (!options.skipAutoLoad && justConnected && panelBox.style.display === 'block' && !isBusy) {
        loadLiveNetworkAndFlight();
      }
    } catch {
      indicator.textContent = '○ Connection unavailable';
      indicator.classList.remove('good');
      setLaunchButtonState('');
      nonDeatAircraftWarning = null;
      renderSetupGuide({
        supportsAutoConnect: true,
        autoConnect: false,
        error: 'Extension service worker unavailable. Try refreshing the page.',
      });
      isConnected = false;
      syncPanelMode();
    }
  }

  function applyRouteFilter(options = {}) {
    if (isBusy) {
      return;
    }

    const autoPickDirection = Boolean(options.autoPickDirection);
    const silentStatus = Boolean(options.silentStatus);
    const keepRouteId = options.keepRouteId || routeSelect.value;

    const livePresets = liveNetwork.allRoutes.filter((route) => route.id !== 'custom');
    const allowedPresets = livePresets.filter((route) =>
      isRegistrationAllowedForRoute(route, detectedRegistration)
    );
    let visiblePresets = [];

    const assignedToAircraft = detectedRegistration
      ? allowedPresets.filter((route) =>
          registrationListIncludes(route.registrations, detectedRegistration)
        )
      : [];
    const assignedFromOrigin = currentOrigin
      ? assignedToAircraft.filter((route) => isOriginDepartureStop(route, currentOrigin))
      : [];

    const byOriginAndAircraft = currentOrigin
      ? allowedPresets.filter(
          (route) =>
            isOriginDepartureStop(route, currentOrigin) &&
            aircraftMatchesRoute(detectedAircraftTokens, route.aircraftTypes)
        )
      : [];
    const byOriginOnly = currentOrigin
      ? allowedPresets.filter((route) => isOriginDepartureStop(route, currentOrigin))
      : [];
    const multiByAircraft = allowedPresets.filter(
      (route) =>
        route.kind !== 'direct' &&
        aircraftMatchesRoute(detectedAircraftTokens, route.aircraftTypes)
    );
    const allMulti = allowedPresets.filter((route) => route.kind !== 'direct');

    if (assignedFromOrigin.length > 0) {
      const seen = new Set(assignedFromOrigin.map((r) => r.id));
      visiblePresets = [
        ...assignedFromOrigin,
        ...byOriginAndAircraft.filter((r) => !seen.has(r.id)),
      ];
    } else if (assignedToAircraft.length > 0) {
      const seen = new Set(assignedToAircraft.map((r) => r.id));
      visiblePresets = [
        ...assignedToAircraft,
        ...byOriginAndAircraft.filter((r) => !seen.has(r.id)),
      ];
    } else if (byOriginAndAircraft.length > 0) {
      visiblePresets = byOriginAndAircraft;
    } else if (byOriginOnly.length > 0) {
      visiblePresets = byOriginOnly;
    } else if (multiByAircraft.length > 0) {
      visiblePresets = multiByAircraft;
    } else {
      visiblePresets = allMulti;
    }

    const savedPref = autoPickDirection ? resolveSavedRouteForCurrentAircraft() : null;
    if (
      savedPref?.ensureRoute &&
      !visiblePresets.some((route) => route.id === savedPref.ensureRoute.id)
    ) {
      visiblePresets = [savedPref.ensureRoute, ...visiblePresets];
    }

    if (
      keepRouteId &&
      keepRouteId !== 'custom' &&
      !visiblePresets.some((route) => route.id === keepRouteId)
    ) {
      const keptRoute = liveNetwork.routesById.get(keepRouteId);
      if (keptRoute && !autoPickDirection) {
        visiblePresets = [keptRoute, ...visiblePresets];
      }
    }

    const visibleOptions = [...visiblePresets, CUSTOM_ROUTE_OPTION];

    routeSelect.replaceChildren(
      ...visibleOptions.map((option) => {
        const element = document.createElement('option');
        element.value = option.id;
        element.textContent = option.text;
        return element;
      })
    );

    const bestMatch = autoPickDirection
      ? pickBestRouteKey(visiblePresets, currentOrigin, currentDestination)
      : null;

    if (savedPref && visibleOptions.some((option) => option.id === savedPref.routeId)) {
      routeSelect.value = savedPref.routeId;
    } else if (bestMatch) {
      routeSelect.value = bestMatch;
    } else if (visibleOptions.some((option) => option.id === keepRouteId)) {
      routeSelect.value = keepRouteId;
    } else if (visiblePresets.length > 0) {
      routeSelect.value =
        pickBestRouteKey(visiblePresets, currentOrigin, currentDestination) || visiblePresets[0].id;
    } else {
      routeSelect.value = 'custom';
    }

    invalidatePreview();
    syncControlStates();
  }

  async function fetchLiveDeatNetwork(forceRefresh = false) {
    isLoadingNetwork = true;
    networkLoadError = '';
    updateAircraftSummaryBar();
    try {
      const rawNetwork = await sendExtensionMessage({
        type: 'DEAT_NETWORK',
        force: forceRefresh,
      });
      liveNetwork = buildLiveNetworkState(rawNetwork);
      try {
        await chrome.storage.local.set({ deatNetworkCache: rawNetwork });
      } catch {
        // Ignore storage quota errors.
      }
    } catch (error) {
      networkLoadError = error instanceof Error ? error.message : String(error);
      try {
        const stored = await chrome.storage.local.get('deatNetworkCache');
        if (stored && stored.deatNetworkCache) {
          liveNetwork = buildLiveNetworkState(stored.deatNetworkCache);
          networkLoadError += ' (using last cached network)';
        }
      } catch {
        // Keep empty custom-only fallback.
      }
    } finally {
      isLoadingNetwork = false;
      updateAircraftSummaryBar();
    }
  }

  async function loadLiveNetworkAndFlight(forceNetworkRefresh = false, options = {}) {
    if (isConnected === false) {
      return;
    }

    const requestId = ++detectionRequestCounter;
    const startingRevision = filterRevision;
    if (!detectedAircraftLabel && !detectedRegistration) {
      aircraftTypeValue.textContent = 'Syncing...';
    }
    if (!currentOrigin) {
      airportNameValue.textContent = 'Syncing...';
    }

    const networkPromise = fetchLiveDeatNetwork(forceNetworkRefresh);
    const flightPromise = callPilopsApi('/flight/current').catch((error) => ({ __error: error }));

    const [, flightResult] = await Promise.all([networkPromise, flightPromise]);
    if (requestId !== detectionRequestCounter || startingRevision !== filterRevision || isBusy) {
      return;
    }

    if (flightResult && !flightResult.__error) {
      nonDeatAircraftWarning = null;
      const flight = flightResult;
      detectedRegistration = String(flight?.aircraft?.registration || '').trim().toUpperCase();
      detectedAircraftLabel = getAircraftTypeLabel(flight);
      detectedAircraftTokens = extractAircraftTypeTokens(flight);
      currentOrigin = flight?.from ? String(flight.from).trim().toUpperCase() : null;
      currentDestination = flight?.to ? String(flight.to).trim().toUpperCase() : null;

      try {
        const flightState = model.state(flight);
        detectedFuelLbs = flightState.fuel;
        try {
          detectedMaxFuelLbs = getMaxTankFuelLbs(flightState);
        } catch {
          detectedMaxFuelLbs = null;
        }
      } catch {
        detectedFuelLbs = Number.isFinite(Number(flight?.fuel)) ? Number(flight.fuel) : null;
        detectedMaxFuelLbs = null;
      }

      fetchRoutes(Boolean(options.fromManualRefresh)).catch(() => {});

      applyRouteFilter({ autoPickDirection: true, silentStatus: true });
      if (networkLoadError) {
        setStatus(\`Active flight detected, but live DEAT network had an issue: \${networkLoadError}\`);
      } else {
        clearStatus();
      }
    } else if (flightResult?.__error?.code === 'NON_DEAT_AIRCRAFT') {
      nonDeatAircraftWarning = flightResult.__error.details || {};
      detectedRegistration = '';
      detectedAircraftLabel = '';
      detectedAircraftTokens = [];
      currentOrigin = null;
      currentDestination = null;
      detectedFuelLbs = null;
      detectedMaxFuelLbs = null;
      invalidatePreview();
      syncControlStates();
    } else {
      nonDeatAircraftWarning = null;
      const message =
        flightResult?.__error instanceof Error
          ? flightResult.__error.message
          : String(flightResult?.__error || 'Active flight unavailable');
      applyRouteFilter({ autoPickDirection: false, silentStatus: true });
      setStatus(\`Live DEAT routes loaded. Active flight check skipped (\${message}).\`);
    }
  }

  async function refreshLoaderData() {
    if (isBusy || isRefreshingLoader) {
      return;
    }

    isRefreshingLoader = true;
    routeCache = null;
    routeCacheTimestamp = 0;
    invalidatePreview();
    syncControlStates();

    try {
      await refreshConnectionIndicator({ skipAutoLoad: true });
      if (isConnected) {
        await loadLiveNetworkAndFlight(true, { fromManualRefresh: true });
      }
    } finally {
      isRefreshingLoader = false;
      syncControlStates();
    }
  }

  function renderPreviewPanel(previewData) {
    const { flightState, additions, warnings, itinerary, plannedFuelLbs } = previewData;

    currentOrigin = flightState.flight.from;
    currentDestination = flightState.flight.to || null;
    detectedFuelLbs = flightState.fuel;
    try {
      detectedMaxFuelLbs = getMaxTankFuelLbs(flightState);
    } catch {
      detectedMaxFuelLbs = null;
    }
    renderRouteStrip();
    updateFuelHint();

    const originIdx = itinerary.indexOf(flightState.flight.from);
    const activeLegs = originIdx >= 0 ? itinerary.slice(originIdx) : itinerary;
    const selectedRoute = liveNetwork.routesById.get(routeSelect.value) || CUSTOM_ROUTE_OPTION;
    const safeColor = getSafeRouteColor(selectedRoute.color);
    if (safeColor) {
      previewRouteBanner.classList.add('has-color');
      previewRouteBanner.style.setProperty('--route-accent', safeColor);
    } else {
      previewRouteBanner.classList.remove('has-color');
      previewRouteBanner.style.removeProperty('--route-accent');
    }
    renderItineraryStops(previewRouteBanner, activeLegs, originIdx >= 0 ? 0 : -1);
    previewRouteBanner.hidden = false;
    isInputsCollapsed = true;
    updateCollapsedInputsBar(previewData);

    const combinedContracts = [...flightState.loaded, ...additions];
    const totalContractWeight = combinedContracts.reduce((sum, item) => sum + item.weight, 0);
    const totalSeats = combinedContracts.reduce((sum, item) => sum + item.seats, 0);
    const additionPayout = additions.reduce((sum, item) => sum + item.price, 0);
    const weightPercent =
      flightState.capacity > 0 ? (100 * (plannedFuelLbs + totalContractWeight)) / flightState.capacity : 0;

    const cardsContainer = selectEl('.cards');
    cardsContainer.replaceChildren();
    const summaryCards = [
      ['PASSENGERS', \`\${totalSeats} / \${flightState.seatLimit}\`, PAX_ICON_SVG, 'tone-pax'],
      ['WEIGHT USED', \`\${formatNumber(weightPercent)}%\`, SCALE_ICON_SVG, 'tone-weight'],
      [
        'ADDED PAYOUT',
        \`P$ \${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(additionPayout)}\`,
        COINS_ICON_SVG,
        'tone-payout',
      ],
    ];

    summaryCards.forEach(([label, value, iconSvg, toneCls]) => {
      const card = createElement('div', 'card');
      const labelEl = createElement('small', \`card-label \${toneCls}\`);
      labelEl.innerHTML = \`\${iconSvg}<span>\${label}</span>\`;
      card.append(labelEl, createElement('strong', '', value));
      cardsContainer.append(card);
    });

    const passengerWeight = combinedContracts
      .filter((item) => item.type === 'PASSENGER')
      .reduce((sum, item) => sum + item.weight, 0);
    const cargoWeight = totalContractWeight - passengerWeight;
    const freeWeight = Math.max(0, flightState.capacity - plannedFuelLbs - totalContractWeight);

    const segments = [
      ['fuel', 'Fuel', plannedFuelLbs, '#f59e0b', FUEL_ICON_SVG, 'tone-fuel'],
      ['pax', 'Passengers', passengerWeight, '#7c3aed', PAX_ICON_SVG, 'tone-pax'],
      ['cargo', 'Cargo', cargoWeight, '#0284c7', CARGO_ICON_SVG, 'tone-cargo'],
      ['free', 'Free', freeWeight, '#64748b', '', ''],
    ];

    const capacityBar = selectEl('.capacity');
    const legendContainer = selectEl('.legend');
    capacityBar.replaceChildren();
    legendContainer.replaceChildren();

    segments.forEach(([cls, label, value, color, iconSvg, toneCls]) => {
      const segment = createElement('span', \`segment \${cls}\`);
      const widthPct = flightState.capacity > 0 ? Math.max(0, (100 * value) / flightState.capacity) : 0;
      segment.style.width = \`\${widthPct}%\`;
      segment.title = \`\${label}: \${formatWeight(value)}\`;
      capacityBar.append(segment);

      const legendItem = createElement('span', \`legend-item \${toneCls}\`);
      if (iconSvg) {
        legendItem.innerHTML = iconSvg;
      } else {
        const dot = createElement('i', 'dot');
        dot.style.background = color;
        legendItem.append(dot);
      }
      legendItem.append(document.createTextNode(\`\${label}: \${formatWeight(value)}\`));
      legendContainer.append(legendItem);
    });

    const nextStop = itinerary[itinerary.indexOf(flightState.flight.from) + 1];
    selectEl('.capacity-note').textContent =
      \`\${formatNumber(toDisplayWeight(plannedFuelLbs + totalContractWeight))} / \${formatWeight(flightState.capacity)} · \` +
      \`\${flightState.loaded.length} existing contracts kept · \` +
      \`\${flightState.flight.aircraft.registration || 'Aircraft'} · \${formatAirportWithCity(flightState.flight.from)} → \${formatAirportWithCity(nextStop)}\`;

    const groupedAdditions = new Map();
    for (const contract of additions) {
      const groupKey = \`\${contract.type}|\${contract.destination}\`;
      if (!groupedAdditions.has(groupKey)) {
        groupedAdditions.set(groupKey, []);
      }
      groupedAdditions.get(groupKey).push(contract);
    }

    const breakdownContainer = selectEl('.breakdown');
    breakdownContainer.replaceChildren();

    for (const [groupKey, items] of groupedAdditions) {
      const [type, destination] = groupKey.split('|');
      const detailsEl = createElement('details', 'group');
      const groupSeats = items.reduce((sum, item) => sum + item.seats, 0);
      const groupWeight = items.reduce((sum, item) => sum + item.weight, 0);
      const groupPrice = items.reduce((sum, item) => sum + item.price, 0);

      const isPax = type === 'PASSENGER';
      const summaryEl = createElement('summary', '');
      const summaryInner = createElement('span', 'group-summary-inner');
      const iconSpan = createElement('span', isPax ? 'tone-pax' : 'tone-cargo');
      iconSpan.innerHTML = isPax ? PAX_ICON_SVG : CARGO_ICON_SVG;
      summaryInner.append(
        iconSpan,
        document.createTextNode(
          \`\${isPax ? 'Passengers' : 'Cargo'} → \${formatAirportWithCity(destination)} · \${isPax ? \`\${groupSeats} seats\` : \`\${items.length} contracts\`}\`
        )
      );
      summaryEl.append(summaryInner);

      detailsEl.append(
        summaryEl,
        createElement(
          'p',
          'muted group-meta',
          \`\${formatWeight(groupWeight)} · P$ \${formatNumber(groupPrice)} · \${items.length} contracts\`
        )
      );

      for (const item of items) {
        detailsEl.append(
          createElement(
            'div',
            'contract',
            \`\${item.id}\\n\${item.seats ? \`\${item.seats} seats · \` : ''}\${formatWeight(item.weight)} · P$ \${formatNumber(item.price)}\\nExpires: \${item.expirationDate}\`
          )
        );
      }

      breakdownContainer.append(detailsEl);
    }

    if (additions.length === 0) {
      breakdownContainer.append(
        createElement('p', 'muted', 'No available contracts fit within your remaining weight and seats.')
      );
    }

    if (warnings.length > 0) {
      breakdownContainer.prepend(
        createElement(
          'p',
          'muted',
          'Paused: you already have contracts onboard for an airport not on this route. Check your Pilops manifest first.'
        )
      );
    }

    selectEl('.results').hidden = false;
    selectEl('.approval').hidden = additions.length === 0;
  }

  async function collectAvailableContracts(origin, flightId, routeIds, aheadAirports, scanControl) {
    const allowedDestinations = new Set(aheadAirports);
    const collectedById = new Map();
    let totalRequests = 0;

    for (let routeIndex = 0; routeIndex < routeIds.length; routeIndex++) {
      if (scanControl.cancelled) {
        throw new ScanCancelledError();
      }

      const routeId = routeIds[routeIndex];
      let totalPages = 1;

      for (let page = 1; page <= totalPages; page++) {
        if (scanControl.cancelled) {
          throw new ScanCancelledError();
        }

        setStatus(
          \`Checking available contracts at \${formatAirportWithCity(origin)} (route \${routeIndex + 1}/\${routeIds.length}, page \${page}/\${totalPages})...\`
        );
        setScanProgress((routeIndex + (page - 1) / Math.max(1, totalPages)) / routeIds.length);

        const queryParams = new URLSearchParams({
          flightId,
          page: String(page),
          limit: '20',
          routeId,
        });

        const payload = await callPilopsApi(\`/goods/\${origin}?\${queryParams}\`);
        totalRequests++;

        if (scanControl.cancelled) {
          throw new ScanCancelledError();
        }

        if (!Array.isArray(payload.data)) {
          throw new Error('Contract list missing.');
        }

        const reportedTotalPages = Number(payload.pagination?.totalPages);
        if (
          !Number.isInteger(reportedTotalPages) ||
          reportedTotalPages < 0 ||
          reportedTotalPages > 500 ||
          Number(payload.pagination?.page) !== page
        ) {
          throw new Error('Unexpected pagination.');
        }

        totalPages = Math.max(1, reportedTotalPages);
        setScanProgress((routeIndex + page / Math.max(1, totalPages)) / routeIds.length);

        for (const rawContract of payload.data) {
          if (rawContract.routeId && rawContract.routeId !== routeId) {
            throw new Error('Route filter mismatch.');
          }
          if (rawContract.location !== origin) {
            continue;
          }
          if (rawContract.flightId && rawContract.flightId !== flightId) {
            continue;
          }
          if (!rawContract.flightId && rawContract.user) {
            continue;
          }

          const contract = model.contract(rawContract);
          const expiryMs = Date.parse(contract.expirationDate);
          if (!Number.isFinite(expiryMs)) {
            throw new Error('Invalid contract expiry.');
          }
          if (expiryMs <= Date.now()) {
            continue;
          }
          if (!allowedDestinations.has(contract.destination)) {
            continue;
          }

          collectedById.set(contract.id, contract);
        }

        await cancelableDelay(100, scanControl);
      }
    }

    return { items: [...collectedById.values()], requests: totalRequests };
  }

  async function runPreviewScan() {
    if (isBusy || isTabUncertain) {
      return;
    }

    invalidatePreview();
    const scanControl = { cancelled: false, onCancel: null };
    activeScan = scanControl;
    isBusy = true;
    isScanning = true;
    setScanProgress(0.05);
    syncControlStates();
    setStatus('Checking your active flight and DEAT routes...');
    refreshConnectionIndicator();

    try {
      const networkReadyPromise =
        liveNetwork.allRoutes.length <= 1 ? fetchLiveDeatNetwork(false) : Promise.resolve();
      const [routes, currentFlight] = await Promise.all([
        fetchRoutes(),
        callPilopsApi('/flight/current'),
        networkReadyPromise,
      ]);

      if (scanControl.cancelled) {
        throw new ScanCancelledError();
      }

      nonDeatAircraftWarning = null;

      const flightState = model.state(currentFlight);
      const origin = flightState.flight.from;
      currentOrigin = origin;
      currentDestination = flightState.flight.to || null;
      detectedRegistration = String(flightState.flight.aircraft?.registration || '').trim().toUpperCase();
      detectedAircraftLabel = getAircraftTypeLabel(flightState.flight);
      detectedAircraftTokens = extractAircraftTypeTokens(flightState.flight);
      detectedFuelLbs = flightState.fuel;
      try {
        detectedMaxFuelLbs = getMaxTankFuelLbs(flightState);
      } catch {
        detectedMaxFuelLbs = null;
      }

      const itinerary = getSelectedItinerary();
      const selectedRoute = liveNetwork.routesById.get(routeSelect.value) || CUSTOM_ROUTE_OPTION;
      const registrationBlock = getRegistrationBlockMessage(
        selectedRoute,
        itinerary,
        flightState.flight.aircraft?.registration
      );
      if (registrationBlock) {
        throw new Error(registrationBlock);
      }

      renderRouteStrip();
      updateFuelHint();

      const originIndex = itinerary.indexOf(origin);
      if (originIndex < 0 || originIndex >= itinerary.length - 1) {
        if (originIndex === itinerary.length - 1) {
          throw new Error(
            \`You are parked at \${formatAirportWithCity(origin)} (the final stop of this direction). Click ⇄ Reverse to fly the return leg.\`
          );
        }
        throw new Error(
          \`Current airport \${formatAirportWithCity(origin)} is not a departure stop on the selected route.\`
        );
      }

      const aheadAirports = itinerary.slice(originIndex + 1);
      const nextStop = aheadAirports[0];

      if (flightState.flight.to && flightState.flight.to !== nextStop) {
        throw new Error(
          \`Your flight destination is set to \${formatAirportWithCity(flightState.flight.to)}, but the next stop on this route is \${formatAirportWithCity(nextStop)}.\`
        );
      }

      const routeIds = getRouteIdsForItinerary(routes, itinerary, origin);
      if (routeIds.length === 0) {
        throw new Error(
          'No active DEAT company routes connect this airport to later stops on your route.'
        );
      }

      const plannedFuelLbs = calculateFuelBudgetLbs(flightState.fuel, fuelInput.value, fuelUnit);
      validatePlannedLoad(flightState, plannedFuelLbs, fuelUnit);

      const remainingWeight = flightState.capacity - plannedFuelLbs - flightState.weight;
      const remainingSeats = flightState.seatLimit - flightState.seats;

      if (remainingWeight < 0 || remainingSeats < 0) {
        throw new Error('Error: existing passengers exceed the seat limit.');
      }

      const contractPool = await collectAvailableContracts(
        origin,
        flightState.flight.id,
        routeIds,
        aheadAirports,
        scanControl
      );

      if (scanControl.cancelled) {
        throw new ScanCancelledError();
      }

      const existingIds = new Set(flightState.loaded.map((contract) => contract.id));
      const candidates = contractPool.items.filter(
        (contract) =>
          !existingIds.has(contract.id) &&
          ((contract.type === 'PASSENGER' && contract.destination === nextStop) ||
            (contract.type === 'CARGO' && aheadAirports.includes(contract.destination)))
      );

      const additions = model.choose(candidates, remainingWeight, remainingSeats);
      const addedWeight = additions.reduce((sum, item) => sum + item.weight, 0);
      const addedSeats = additions.reduce((sum, item) => sum + item.seats, 0);

      if (addedWeight > remainingWeight + FLOAT_TOLERANCE || addedSeats > remainingSeats) {
        throw new Error('Internal capacity check failed.');
      }

      const warnings = flightState.loaded.filter((contract) =>
        contract.type === 'PASSENGER'
          ? contract.destination !== nextStop
          : !aheadAirports.includes(contract.destination)
      );

      const syncPayload = {
        flightId: flightState.flight.id,
        goods: [...existingIds, ...additions.map((contract) => contract.id)],
      };

      activePlan = {
        signature: model.signature(flightState),
        fuelForPlanning: plannedFuelLbs,
        fuelUnit,
        payload: syncPayload,
        additions,
        warnings,
        next: nextStop,
        selectedRouteId: routeSelect.value,
        itinerary,
        created: Date.now(),
      };

      const routeName = selectedRoute?.name || 'Custom itinerary';
      lastPreviewRender = {
        flightState,
        additions,
        warnings,
        itinerary,
        plannedFuelLbs,
        routeName,
        routeIdsCount: routeIds.length,
        candidatesCount: candidates.length,
        requestsCount: contractPool.requests,
        syncPayload,
      };

      renderPreviewPanel(lastPreviewRender);

      if (warnings.length > 0) {
        setStatus(
          'Paused: you already have contracts onboard for an airport not on this route. Check them in Pilops first.'
        );
      } else if (additions.length > 0) {
        clearStatus();
      } else {
        setStatus('No additional contracts fit right now. Your current load is unchanged.');
      }

      if (additions.length === 0) {
        activePlan = null;
        selectEl('.approval').hidden = true;
      }
    } catch (error) {
      invalidatePreview();
      if (error instanceof ScanCancelledError) {
        setStatus('Scan cancelled. Nothing was loaded.');
      } else if (error?.code === 'NON_DEAT_AIRCRAFT') {
        nonDeatAircraftWarning = error.details || {};
      } else {
        const message = error instanceof Error ? error.message : String(error);
        setStatus(
          \`\${message.startsWith('Error:') ? '' : 'Stopped: '}\${message}\\nNothing was loaded.\`
        );
      }
    } finally {
      activeScan = null;
      isScanning = false;
      isBusy = false;
      setScanProgress(null);
      syncControlStates();
    }
  }

  function openPanel() {
    if (host.parentElement !== document.documentElement) {
      document.documentElement.appendChild(host);
    }
    host.style.cssText = HOST_BASE_STYLE + 'display:block';
    panelBox.style.display = 'block';
    launchButton.classList.add('is-open');
    launchButton.setAttribute('aria-expanded', 'true');
    if (panelPosition) {
      applyPanelPosition(panelPosition);
    }
    syncLauncherDock();
    refreshConnectionIndicator({ skipAutoLoad: true }).then(() => {
      if (isConnected) {
        lastAutoRefreshAt = Date.now();
        loadLiveNetworkAndFlight(false);
      }
    });
  }

  function closePanel() {
    if (isBusy) {
      return;
    }
    panelBox.style.display = 'none';
    launchButton.classList.remove('is-open');
    launchButton.setAttribute('aria-expanded', 'false');
    updateHostVisibility();
  }

  launchButton.addEventListener('click', () => {
    if (panelBox.style.display === 'block') {
      closePanel();
    } else {
      openPanel();
    }
  });

  closeButton.addEventListener('click', closePanel);

  brandHeader.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button')) {
      return;
    }
    event.preventDefault();
    const rect = panelBox.getBoundingClientRect();
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    let moved = false;
    let latestPos = { left: rect.left, top: rect.top };

    brandHeader.classList.add('dragging');

    const onPointerMove = (moveEvent) => {
      moved = true;
      latestPos = {
        left: moveEvent.clientX - offsetX,
        top: moveEvent.clientY - offsetY,
      };
      applyPanelPosition(latestPos);
    };

    const onPointerUp = () => {
      brandHeader.classList.remove('dragging');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (moved) {
        const finalRect = panelBox.getBoundingClientRect();
        panelPosition = { left: Math.round(finalRect.left), top: Math.round(finalRect.top) };
        chrome.storage.local.set({ panelPosition }).catch(() => {});
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  });

  brandHeader.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) {
      return;
    }
    panelPosition = null;
    applyPanelPosition(null);
    chrome.storage.local.remove('panelPosition').catch(() => {});
  });

  window.addEventListener('resize', () => {
    if (panelPosition && panelBox.style.display === 'block') {
      applyPanelPosition(panelPosition);
    }
    scheduleDockSync();
  });

  setupRefreshButton.addEventListener('click', () => {
    window.location.reload();
  });

  setupRecheckButton.addEventListener('click', () => {
    refreshConnectionIndicator();
  });

  refreshPilopsButton.addEventListener('click', () => {
    window.location.reload();
  });

  expandInputsButton.addEventListener('click', () => {
    if (isBusy) {
      return;
    }
    isInputsCollapsed = false;
    setupInputsContainer.hidden = false;
    collapsedInputsBar.hidden = true;
  });

  refreshLoaderButton.addEventListener('click', () => {
    refreshLoaderData();
  });

  nonDeatRefreshButton.addEventListener('click', () => {
    refreshLoaderData();
  });

  function reverseActiveRoute() {
    if (isBusy) {
      return;
    }

    if (routeSelect.value === 'custom') {
      const codes = String(customInput.value || '')
        .toUpperCase()
        .split(/[\\s,>+→-]+/)
        .filter(Boolean);
      if (codes.length < 2) {
        return;
      }
      customInput.value = codes.reverse().join(' ');
      saveRoutePreferenceForAircraft();
      invalidatePreview();
      syncControlStates();
      return;
    }

    const reversedRoute = getReverseRouteOption(routeSelect.value);
    if (!reversedRoute) {
      return;
    }

    filterRevision++;
    const hasOption = Array.from(routeSelect.options).some((opt) => opt.value === reversedRoute.id);
    if (!hasOption) {
      applyRouteFilter({ keepRouteId: reversedRoute.id, silentStatus: true });
    }
    routeSelect.value = reversedRoute.id;
    saveRoutePreferenceForAircraft();
    invalidatePreview();
    syncControlStates();
  }

  reverseRouteButton.addEventListener('click', reverseActiveRoute);
  destMismatchFixButton.addEventListener('click', reverseActiveRoute);

  routeSelect.addEventListener('change', () => {
    filterRevision++;
    saveRoutePreferenceForAircraft();
    fetchRoutes().catch(() => {});
    invalidatePreview();
    syncControlStates();
  });

  customInput.addEventListener('input', () => {
    if (routeSelect.value === 'custom') {
      saveRoutePreferenceForAircraft();
    }
    invalidatePreview();
    syncControlStates();
  });

  let panelTheme = 'dark';

  function applyPanelTheme(nextTheme, persistPreference = true) {
    panelTheme = nextTheme === 'light' ? 'light' : 'dark';
    if (panelTheme === 'light') {
      wrapper.setAttribute('data-deat-theme', 'light');
      themeToggleButton.innerHTML = MOON_ICON_SVG;
      themeToggleButton.title = 'Switch to dark theme';
    } else {
      wrapper.removeAttribute('data-deat-theme');
      themeToggleButton.innerHTML = SUN_ICON_SVG;
      themeToggleButton.title = 'Switch to light theme';
    }
    if (persistPreference) {
      chrome.storage.local.set({ panelTheme }).catch(() => {});
    }
  }

  themeToggleButton.addEventListener('click', () => {
    applyPanelTheme(panelTheme === 'dark' ? 'light' : 'dark', true);
  });

  fuelInput.addEventListener('input', () => {
    invalidatePreview();
    syncControlStates();
  });

  function applyWeightUnit(nextUnit, persistPreference = true) {
    if (nextUnit !== 'KG' && nextUnit !== 'LBS') {
      return;
    }
    if (nextUnit !== fuelUnit) {
      if (fuelInput.value !== '' && Number.isFinite(Number(fuelInput.value))) {
        const converted =
          fuelUnit === 'KG'
            ? Number(fuelInput.value) / KG_PER_LB
            : Number(fuelInput.value) * KG_PER_LB;
        fuelInput.value = String(Number(converted.toFixed(6)));
      }
      fuelUnit = nextUnit;
    }
    fuelUnitButton.textContent = fuelUnit;
    if (activePlan) {
      activePlan.fuelUnit = fuelUnit;
    }
    if (lastPreviewRender) {
      const wasCollapsed = isInputsCollapsed;
      renderPreviewPanel(lastPreviewRender);
      isInputsCollapsed = wasCollapsed;
      updateCollapsedInputsBar(lastPreviewRender);
    }
    if (lastVerifiedLoadState) {
      renderLoadSuccessCard(lastVerifiedLoadState);
    }
    if (persistPreference) {
      chrome.storage.local.set({ weightUnit: fuelUnit }).catch(() => {});
    }
    syncControlStates();
  }

  fuelUnitButton.addEventListener('click', () => {
    applyWeightUnit(fuelUnit === 'KG' ? 'LBS' : 'KG', true);
  });

  cancelScanButton.addEventListener('click', () => {
    if (!activeScan || activeScan.cancelled) {
      return;
    }
    activeScan.cancelled = true;
    cancelScanButton.disabled = true;
    setStatus('Cancelling route scan...');
    if (typeof activeScan.onCancel === 'function') {
      activeScan.onCancel();
    }
  });

  previewButton.addEventListener('click', () => {
    runPreviewScan();
  });

  applyButton.addEventListener('click', async () => {
    if (isBusy || !activePlan || activePlan.warnings.length > 0) {
      return;
    }

    if (Date.now() - activePlan.created >= PREVIEW_TTL_MS) {
      runPreviewScan();
      return;
    }

    const approvedPlan = activePlan;
    isBusy = true;
    syncControlStates();
    let postAttempted = false;

    try {
      const liveState = model.state(await callPilopsApi('/flight/current'));
      if (model.signature(liveState) !== approvedPlan.signature) {
        throw new Error('Your flight, fuel, or manifest changed. Calculate a fresh preview.');
      }

      const approvedRoute =
        liveNetwork.routesById.get(approvedPlan.selectedRouteId) || CUSTOM_ROUTE_OPTION;
      const liveRegBlock = getRegistrationBlockMessage(
        approvedRoute,
        approvedPlan.itinerary,
        liveState.flight.aircraft?.registration
      );
      if (liveRegBlock) {
        throw new Error(liveRegBlock);
      }

      if (
        approvedPlan.additions.some(
          (contract) => Date.parse(contract.expirationDate) <= Date.now()
        )
      ) {
        throw new Error('One of the planned contracts just expired. Calculate a fresh preview.');
      }

      const effectiveFuel = Math.max(liveState.fuel, approvedPlan.fuelForPlanning);
      validatePlannedLoad(liveState, effectiveFuel, fuelUnit);

      const addedWeight = approvedPlan.additions.reduce((sum, item) => sum + item.weight, 0);
      const addedSeats = approvedPlan.additions.reduce((sum, item) => sum + item.seats, 0);

      if (
        effectiveFuel + liveState.weight + addedWeight > liveState.capacity + FLOAT_TOLERANCE ||
        liveState.seats + addedSeats > liveState.seatLimit
      ) {
        throw new Error('Aircraft weight or seat capacity check failed.');
      }

      activePlan = null;
      applyButton.disabled = true;
      selectEl('.approval').hidden = true;

      postAttempted = true;
      setStatus('Loading contracts onto your flight...');

      let writeError = null;
      try {
        await callPilopsApi('/goods/flight/sync', approvedPlan.payload);
      } catch (error) {
        writeError = error;
      }

      const postWriteFlight = await callPilopsApi('/flight/current');
      if (
        postWriteFlight.id !== approvedPlan.payload.flightId ||
        !Array.isArray(postWriteFlight.goods)
      ) {
        throw new Error('Could not verify your updated flight.');
      }

      const expectedIds = new Set(approvedPlan.payload.goods);
      const actualIds = new Set(postWriteFlight.goods.map((contract) => contract.id));

      if (
        actualIds.size !== expectedIds.size ||
        ![...expectedIds].every((id) => actualIds.has(id))
      ) {
        throw new Error(
          'Your Pilops manifest differs from the approved load.' +
            (writeError ? ' The server also returned an error.' : '')
        );
      }

      const verifiedState = model.state(postWriteFlight);
      renderLoadSuccessCard(verifiedState);
    } catch (error) {
      invalidatePreview();
      if (postAttempted) {
        isTabUncertain = true;
      }

      const message = error instanceof Error ? error.message : String(error);
      setStatus(
        \`Stopped: \${message}\` +
          (postAttempted
            ? '\\nA load request was sent. Please check your Pilops manifest manually and refresh before loading again.'
            : '\\nNothing was loaded.')
      );
    } finally {
      isBusy = false;
      syncControlStates();
    }
  });

  function maybeAutoRefreshOnReturn() {
    refreshConnectionIndicator();
    if (
      panelBox.style.display === 'block' &&
      isConnected === true &&
      !isBusy &&
      !isRefreshingLoader &&
      !activePlan &&
      !lastVerifiedLoadState &&
      Date.now() - lastAutoRefreshAt > 10_000
    ) {
      lastAutoRefreshAt = Date.now();
      loadLiveNetworkAndFlight(false);
    }
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') {
      return;
    }
    if (changes.connectionStatusChangedAt || changes.autoConnect) {
      refreshConnectionIndicator();
    }
    if (changes.weightUnit && !isBusy) {
      applyWeightUnit(changes.weightUnit.newValue, false);
    }
    if (changes.panelTheme) {
      applyPanelTheme(changes.panelTheme.newValue, false);
    }
    if (changes.savedRoutesByRegistration?.newValue) {
      savedRoutesByRegistration = changes.savedRoutesByRegistration.newValue;
    }
  });

  window.addEventListener('popstate', () => {
    updateHostVisibility();
  });

  window.addEventListener('hashchange', () => {
    updateHostVisibility();
  });

  window.addEventListener('focus', maybeAutoRefreshOnReturn);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      maybeAutoRefreshOnReturn();
    }
  });

  applyPanelTheme('dark', false);
  chrome.storage.local
    .get(['weightUnit', 'panelTheme', 'savedRoutesByRegistration', 'panelPosition'])
    .then((stored) => {
      if (stored.weightUnit === 'KG' || stored.weightUnit === 'LBS') {
        applyWeightUnit(stored.weightUnit, false);
      }
      if (stored.panelTheme === 'light' || stored.panelTheme === 'dark') {
        applyPanelTheme(stored.panelTheme, false);
      }
      if (stored.savedRoutesByRegistration && typeof stored.savedRoutesByRegistration === 'object') {
        savedRoutesByRegistration = stored.savedRoutesByRegistration;
      }
      if (
        stored.panelPosition &&
        Number.isFinite(stored.panelPosition.left) &&
        Number.isFinite(stored.panelPosition.top)
      ) {
        panelPosition = stored.panelPosition;
        if (panelBox.style.display === 'block') {
          applyPanelPosition(panelPosition);
        }
      }
    })
    .catch(() => {});

  setInterval(() => {
    if (!activePlan) {
      return;
    }
    const remainingMs = Math.max(0, PREVIEW_TTL_MS - (Date.now() - activePlan.created));
    const minutes = Math.floor(remainingMs / 60_000);
    const seconds = String(Math.floor(remainingMs / 1000) % 60).padStart(2, '0');
    selectEl('.expiry').textContent =
      remainingMs > 0
        ? \`Preview valid for \${minutes}:\${seconds} · Avoid changing fuel or contracts.\`
        : 'Preview expired — click Recalculate preview below.';
    syncControlStates();
  }, 1000);

  document.documentElement.appendChild(host);
  document.documentElement.appendChild(dockHost);
  updateHostVisibility();
  setInterval(updateHostVisibility, 1500);
  if (document.body && typeof MutationObserver === 'function') {
    const dockObserver = new MutationObserver(() => {
      if (!isSyncingDock && isFlightPlanningPath()) {
        scheduleDockSync();
      }
    });
    dockObserver.observe(document.body, { childList: true, subtree: true });
  }
  applyRouteFilter({ silentStatus: true });
  renderRouteStrip();
  updateAircraftSummaryBar();
  updateFuelHint();
  refreshConnectionIndicator();
})();
`;
}
