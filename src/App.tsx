import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileImage,
  FileText,
  FolderArchive,
  Moon,
  Search,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  AUDIT_FINDINGS,
  FUNCTIONALITY_PARITY,
  downloadExtensionZip,
  downloadSingleFile,
  getExtensionFiles,
  type ExtensionFileEntry,
  type ExtensionVariant,
} from './extension/packageBuilder';

type WorkspaceTab = 'audit' | 'files' | 'guide';
type ThemeMode = 'light' | 'dark';

function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return 'PNG asset';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function DeatLogoMark({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="79 69 842 842"
      xmlns="http://www.w3.org/2000/svg"
      fillRule="evenodd"
      clipRule="evenodd"
      strokeLinejoin="round"
      strokeMiterlimit={2}
      aria-hidden="true"
    >
      <g transform="matrix(2.97583,0,0,2.97583,-5115.365611,-3020.285891)">
        <g transform="matrix(1.368509,0,0,1.368509,-729.551774,-435.019899)">
          <path
            d="M1820.807,1087.736C1820.733,1087.624 1820.593,1087.577 1820.467,1087.622C1820.341,1087.666 1820.261,1087.791 1820.274,1087.924C1821.434,1096.22 1830.806,1145.864 1894.183,1204.553C1913.813,1222.731 1885.395,1260.71 1876.718,1271.367C1876.565,1271.551 1876.571,1271.821 1876.734,1271.997C1876.897,1272.174 1877.165,1272.202 1877.361,1272.063C1895.583,1259.174 1990.444,1192.075 2003.464,1182.866C2003.64,1182.741 2003.708,1182.514 2003.631,1182.313C2003.553,1182.112 2003.349,1181.99 2003.136,1182.016C1988.483,1183.409 1888.082,1188.926 1820.807,1087.736Z"
            fill="#ffffff"
          />
        </g>
        <g transform="matrix(0.954265,0,0,0.954265,113.219774,76.839657)">
          <path
            d="M1866.646,1084.6C1917.904,1084.6 1959.519,1126.215 1959.519,1177.474C1959.519,1228.732 1917.904,1270.347 1866.646,1270.347C1815.387,1270.347 1773.772,1228.732 1773.772,1177.474C1773.772,1126.215 1815.387,1084.6 1866.646,1084.6ZM1866.646,1103.659C1825.906,1103.659 1792.831,1136.734 1792.831,1177.474C1792.831,1218.213 1825.906,1251.288 1866.646,1251.288C1907.385,1251.288 1940.46,1218.213 1940.46,1177.474C1940.46,1136.734 1907.385,1103.659 1866.646,1103.659Z"
            fill="#ffffff"
          />
        </g>
      </g>
    </svg>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('audit');
  const [variant, setVariant] = useState<ExtensionVariant>('webrequest');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [selectedFileName, setSelectedFileName] = useState<string>('content.js');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState<boolean>(false);
  const [zipFeedback, setZipFeedback] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const files = useMemo(() => getExtensionFiles(variant), [variant]);

  const filteredFiles = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return files;
    }
    return files.filter(
      (file) =>
        file.name.toLowerCase().includes(query) ||
        file.summary.toLowerCase().includes(query) ||
        (file.content && file.content.toLowerCase().includes(query))
    );
  }, [files, searchQuery]);

  const selectedFile: ExtensionFileEntry = useMemo(() => {
    return files.find((item) => item.name === selectedFileName) || files[0];
  }, [files, selectedFileName]);

  const totalCodeLines = useMemo(
    () => files.reduce((sum, item) => sum + item.lineCount, 0),
    [files]
  );

  async function handleDownloadZip() {
    if (zipBusy) {
      return;
    }
    setZipBusy(true);
    setZipFeedback(null);
    try {
      const archiveName = await downloadExtensionZip(variant);
      setZipFeedback(`Downloaded ${archiveName}`);
    } catch (error) {
      setZipFeedback(
        error instanceof Error ? `Export failed: ${error.message}` : 'Export failed.'
      );
    } finally {
      setZipBusy(false);
    }
  }

  async function handleCopyFile(file: ExtensionFileEntry) {
    if (!file.content) {
      return;
    }
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedFile(file.name);
      setTimeout(() => {
        setCopiedFile((current) => (current === file.name ? null : current));
      }, 2000);
    } catch {
      setZipFeedback('Clipboard copy was blocked by the browser.');
    }
  }

  function renderFileIcon(file: ExtensionFileEntry) {
    if (file.kind === 'image') {
      return (
        <FileImage
          className="h-4 w-4 shrink-0 text-[#6e7785] dark:text-[#94a3b8]"
          aria-hidden="true"
        />
      );
    }
    if (file.language === 'text') {
      return (
        <FileText
          className="h-4 w-4 shrink-0 text-[#6e7785] dark:text-[#94a3b8]"
          aria-hidden="true"
        />
      );
    }
    return (
      <FileCode2
        className="h-4 w-4 shrink-0 text-[#6e7785] dark:text-[#94a3b8]"
        aria-hidden="true"
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#eef2f7] text-[#12161f] dark:bg-[#0a0e16] dark:text-[#f1f5f9]">
      <header className="sticky top-0 z-20 px-4 pt-3 sm:px-6">
        <div className="surface-card mx-auto flex max-w-[1360px] items-center justify-between gap-8 overflow-hidden rounded-[16px] pr-3">
          <a
            href="#top"
            onClick={(event) => {
              event.preventDefault();
              setActiveTab('audit');
            }}
            className="inline-flex h-14 items-center gap-2.5 bg-[#ee1c25] px-5 text-[17px] font-bold tracking-[-0.02em] text-white whitespace-nowrap shrink-0 hover:bg-[#d8161f]"
          >
            <DeatLogoMark className="h-5 w-5 shrink-0" />
            <span>
              <em className="font-extrabold italic">DEAT</em> Loader
            </span>
          </a>

          <nav
            aria-label="Workspace sections"
            className="flex items-center gap-6 text-[13.5px] font-semibold"
          >
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`border-b-2 py-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'audit'
                  ? 'border-[#ee1c25] text-[#12161f] dark:text-[#f1f5f9]'
                  : 'border-transparent text-[#47505e] hover:text-[#12161f] dark:text-[#94a3b8] dark:hover:text-[#f1f5f9]'
              }`}
            >
              Audit Summary
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className={`border-b-2 py-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'files'
                  ? 'border-[#ee1c25] text-[#12161f] dark:text-[#f1f5f9]'
                  : 'border-transparent text-[#47505e] hover:text-[#12161f] dark:text-[#94a3b8] dark:hover:text-[#f1f5f9]'
              }`}
            >
              Extension Files
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`border-b-2 py-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'guide'
                  ? 'border-[#ee1c25] text-[#12161f] dark:text-[#f1f5f9]'
                  : 'border-transparent text-[#47505e] hover:text-[#12161f] dark:text-[#94a3b8] dark:hover:text-[#f1f5f9]'
              }`}
            >
              Install &amp; Defender Guide
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={zipBusy}
              className="cta-red-shadow inline-flex h-10 items-center gap-2 rounded-[12px] bg-[#ee1c25] px-4 text-[13px] font-bold text-white hover:bg-[#d8161f] active:scale-[0.98] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ee1c25]"
            >
              <FolderArchive className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{zipBusy ? 'Building ZIP...' : 'Download Extension ZIP'}</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-[1360px] px-4 py-7 sm:px-6">
        <section className="surface-card mb-7 overflow-hidden rounded-[22px]">
          <div className="relative overflow-hidden bg-[#ee1c25] px-6 py-5 text-white">
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
              viewBox="0 0 1200 120"
              preserveAspectRatio="none"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M-20 102 Q 320 -18 680 68 T 1240 24"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeDasharray="6 7"
                strokeLinecap="round"
              />
              <path
                d="M120 124 Q 540 34 980 108"
                stroke="#ffffff"
                strokeWidth="1.4"
                strokeDasharray="4 8"
                strokeLinecap="round"
              />
              <circle cx="680" cy="68" r="3.5" fill="#ffffff" />
              <circle cx="980" cy="108" r="2.8" fill="#ffffff" />
            </svg>
            <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[16px] border border-white/25 bg-white/15">
                  <DeatLogoMark className="h-8 w-8" />
                </div>
                <div>
                  <p className="font-tech text-[11px] font-semibold tracking-[0.04em] text-white/85">
                    Manifest V3 · v1.7.1 · Live DEAT Global Route Network · apiv2.pilops.com
                  </p>
                  <h1
                    className="mt-0.5 text-[22px] font-bold tracking-[-0.02em] text-white"
                    style={{ textWrap: 'balance' }}
                  >
                    <em className="font-extrabold italic">DEAT</em> Loader Extension Workbench
                  </h1>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTheme((current) => (current === 'light' ? 'dark' : 'light'))}
                  aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
                  title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/18 text-white hover:bg-white/28 active:scale-95 cursor-pointer"
                >
                  {theme === 'light' ? (
                    <Moon className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Sun className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-5 px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
            <p className="max-w-2xl text-[13.5px] leading-6 text-[#47505e] dark:text-[#cbd5e1]">
              Audited Manifest V3 build without page-level fetch or XHR hooking, redesigned with
              DEAT&apos;s Apple-inspired aviation utility interface for both Light and Dark modes
              while preserving every live route check, capacity calculation, and approval safeguard.
            </p>

            <div className="flex flex-col items-start gap-2 lg:items-end shrink-0">
              <span className="text-[11px] font-semibold text-[#6e7785] dark:text-[#94a3b8]">
                Package authentication mode
              </span>
              <div
                role="group"
                aria-label="Choose extension build variant"
                className="inline-flex rounded-[12px] border border-black/[0.06] bg-black/[0.045] p-1 dark:border-white/[0.08] dark:bg-white/[0.07]"
              >
                <button
                  type="button"
                  onClick={() => setVariant('webrequest')}
                  className={`rounded-[9px] px-3.5 py-2 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    variant === 'webrequest'
                      ? 'bg-white text-[#12161f] shadow-xs dark:bg-[#141b28] dark:text-[#f1f5f9]'
                      : 'text-[#47505e] hover:text-[#12161f] dark:text-[#94a3b8] dark:hover:text-[#f1f5f9]'
                  }`}
                >
                  Standard (Native webRequest)
                </button>
                <button
                  type="button"
                  onClick={() => setVariant('manual-only')}
                  className={`rounded-[9px] px-3.5 py-2 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    variant === 'manual-only'
                      ? 'bg-white text-[#12161f] shadow-xs dark:bg-[#141b28] dark:text-[#f1f5f9]'
                      : 'text-[#47505e] hover:text-[#12161f] dark:text-[#94a3b8] dark:hover:text-[#f1f5f9]'
                  }`}
                >
                  Manual Token Only
                </button>
              </div>
              {zipFeedback && (
                <p
                  className="font-tech text-[12px] font-semibold text-[#15803d] dark:text-[#22c55e]"
                  role="status"
                >
                  {zipFeedback}
                </p>
              )}
            </div>
          </div>
        </section>

        {activeTab === 'audit' && (
          <div className="space-y-7">
            <section aria-label="Package summary metrics">
              <div className="surface-card grid grid-cols-2 divide-y divide-black/[0.06] overflow-hidden rounded-[16px] dark:divide-white/[0.08] md:grid-cols-4 md:divide-x md:divide-y-0">
                <div className="bg-black/[0.015] p-5 dark:bg-white/[0.02]">
                  <p className="text-[11px] font-semibold text-[#6e7785] dark:text-[#94a3b8]">
                    Package files
                  </p>
                  <p className="font-tech mt-1 text-2xl font-bold text-[#12161f] dark:text-[#f1f5f9]">
                    {files.length}
                  </p>
                  <p className="font-tech mt-1 text-[11.5px] text-[#6e7785] dark:text-[#94a3b8]">
                    {totalCodeLines.toLocaleString()} readable source lines
                  </p>
                </div>
                <div className="bg-black/[0.015] p-5 dark:bg-white/[0.02]">
                  <p className="text-[11px] font-semibold text-[#6e7785] dark:text-[#94a3b8]">
                    Removed legacy files
                  </p>
                  <p className="font-tech mt-1 text-2xl font-bold text-[#12161f] dark:text-[#f1f5f9]">
                    3
                  </p>
                  <p className="font-tech mt-1 text-[11.5px] text-[#6e7785] dark:text-[#94a3b8]">
                    auth-observer.js · auth-bridge.js · routes.js
                  </p>
                </div>
                <div className="bg-black/[0.015] p-5 dark:bg-white/[0.02]">
                  <p className="text-[11px] font-semibold text-[#6e7785] dark:text-[#94a3b8]">
                    Declared permissions
                  </p>
                  <p className="font-tech mt-1 text-2xl font-bold text-[#12161f] dark:text-[#f1f5f9]">
                    {variant === 'webrequest' ? '2' : '1'}
                  </p>
                  <p className="mt-1 text-[11.5px] text-[#6e7785] dark:text-[#94a3b8]">
                    {variant === 'webrequest'
                      ? 'storage · webRequest (no MAIN world)'
                      : 'storage only (zero header inspection)'}
                  </p>
                </div>
                <div className="bg-black/[0.015] p-5 dark:bg-white/[0.02]">
                  <p className="text-[11px] font-semibold text-[#6e7785] dark:text-[#94a3b8]">
                    Route data source
                  </p>
                  <p className="font-tech mt-1 text-2xl font-bold text-[#12161f] dark:text-[#f1f5f9]">
                    Live + Custom
                  </p>
                  <p className="mt-1 text-[11.5px] text-[#6e7785] dark:text-[#94a3b8]">
                    DEAT Global Route Network (Firestore REST)
                  </p>
                </div>
              </div>
            </section>

            <section className="surface-card overflow-hidden rounded-[22px] p-6">
              <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
                <div>
                  <h2 className="text-[17px] font-bold tracking-[-0.015em] text-[#12161f] dark:text-[#f1f5f9]">
                    Why the original code triggered Defender ML
                  </h2>
                  <p className="mt-1 text-[13px] text-[#47505e] dark:text-[#cbd5e1]">
                    Every pattern in the original extension that resembled a credential grabber, and
                    how DEAT Loader replaces it with standard Manifest V3 behavior.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('files')}
                  className="text-[13px] font-semibold text-[#ee1c25] hover:text-[#d8161f] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Inspect rewritten source files →
                </button>
              </div>

              <div className="overflow-x-auto rounded-[16px] border border-black/[0.06] bg-black/[0.02] dark:border-white/[0.08] dark:bg-white/[0.03]">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-black/[0.06] text-[11px] font-semibold text-[#6e7785] dark:border-white/[0.08] dark:text-[#94a3b8]">
                      <th className="px-4 py-3">Original file</th>
                      <th className="px-4 py-3">Heuristic signal</th>
                      <th className="px-4 py-3">Clean rewrite applied</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] align-top dark:divide-white/[0.08]">
                    {AUDIT_FINDINGS.map((finding) => (
                      <tr
                        key={finding.id}
                        className="hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                      >
                        <td className="px-4 py-4">
                          <div className="font-tech text-[12.5px] font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                            {finding.originalFile}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-[#6e7785] dark:text-[#94a3b8]">
                            {finding.riskCategory}
                          </div>
                        </td>
                        <td className="px-4 py-4 leading-6 text-[#47505e] dark:text-[#cbd5e1]">
                          {finding.triggerReason}
                        </td>
                        <td className="px-4 py-4 leading-6 text-[#12161f] dark:text-[#f1f5f9]">
                          {finding.remediation}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="surface-card overflow-hidden rounded-[22px] p-6">
              <div className="mb-5">
                <h2 className="text-[17px] font-bold tracking-[-0.015em] text-[#12161f] dark:text-[#f1f5f9]">
                  Preserved gameplay and safety behavior
                </h2>
                <p className="mt-1 text-[13px] text-[#47505e] dark:text-[#cbd5e1]">
                  All Pilops API endpoints, optimization math, and DEAT Airlines safeguards remain
                  intact.
                </p>
              </div>

              <div className="grid grid-cols-1 divide-y divide-black/[0.06] overflow-hidden rounded-[16px] border border-black/[0.06] bg-black/[0.02] dark:divide-white/[0.08] dark:border-white/[0.08] dark:bg-white/[0.03] md:grid-cols-2 lg:grid-cols-3 lg:divide-y-0">
                {FUNCTIONALITY_PARITY.map((item, idx) => (
                  <div
                    key={item.feature}
                    className={`p-5 ${
                      idx >= 3 ? 'lg:border-t lg:border-black/[0.06] dark:lg:border-white/[0.08]' : ''
                    } ${
                      idx % 3 !== 0
                        ? 'lg:border-l lg:border-black/[0.06] dark:lg:border-white/[0.08]'
                        : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <ShieldCheck
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d] dark:text-[#22c55e]"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="text-[13.5px] font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                          {item.feature}
                        </h3>
                        <p className="mt-1.5 text-[12.5px] leading-6 text-[#47505e] dark:text-[#cbd5e1]">
                          {item.detail}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'files' && (
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_minmax(0,1fr)]">
            <aside className="surface-card flex flex-col overflow-hidden rounded-[22px]">
              <div className="border-b border-black/[0.06] p-4 dark:border-white/[0.08]">
                <label htmlFor="fileSearch" className="sr-only">
                  Filter extension files
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6e7785] dark:text-[#94a3b8]"
                    aria-hidden="true"
                  />
                  <input
                    id="fileSearch"
                    type="text"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Filter files or code..."
                    className="w-full rounded-[12px] border border-transparent bg-black/[0.045] py-2 pl-9 pr-3 text-[13px] text-[#12161f] placeholder:text-[#6e7785] hover:bg-black/[0.065] focus:border-[#ee1c25] focus:bg-white focus:shadow-[0_0_0_3px_rgba(238,28,37,0.12)] focus:outline-none dark:bg-white/[0.07] dark:text-[#f1f5f9] dark:placeholder:text-[#94a3b8] dark:hover:bg-white/[0.09] dark:focus:bg-[#141b28]"
                  />
                </div>
              </div>

              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {filteredFiles.length === 0 ? (
                  <div className="p-5 text-[13px] text-[#6e7785] dark:text-[#94a3b8]">
                    No files match &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  filteredFiles.map((file) => {
                    const isSelected = file.name === selectedFile.name;
                    return (
                      <button
                        key={file.name}
                        type="button"
                        onClick={() => setSelectedFileName(file.name)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer ${
                          isSelected
                            ? 'bg-black/[0.045] text-[#12161f] dark:bg-white/[0.07] dark:text-[#f1f5f9]'
                            : 'text-[#47505e] hover:bg-black/[0.03] dark:text-[#cbd5e1] dark:hover:bg-white/[0.045]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {renderFileIcon(file)}
                          <span className="font-tech truncate text-[12.5px] font-semibold">
                            {file.name}
                          </span>
                        </span>
                        <span className="font-tech shrink-0 text-[11px] text-[#6e7785] dark:text-[#94a3b8]">
                          {formatBytes(file.byteSize)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-auto border-t border-black/[0.06] bg-black/[0.025] p-4 text-[11.5px] leading-5 text-[#47505e] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#94a3b8]">
                Removed from package: <span className="font-tech font-semibold">auth-observer.js</span>,{' '}
                <span className="font-tech font-semibold">auth-bridge.js</span>, and{' '}
                <span className="font-tech font-semibold">routes.js</span>.
              </div>
            </aside>

            <div className="surface-card min-w-0 overflow-hidden rounded-[22px]">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <h2 className="font-tech text-[15px] font-bold text-[#12161f] dark:text-[#f1f5f9]">
                      {selectedFile.name}
                    </h2>
                    <span className="text-[#6e7785] dark:text-[#94a3b8]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[12px] font-medium text-[#47505e] dark:text-[#cbd5e1]">
                      {selectedFile.statusLabel}
                    </span>
                    {selectedFile.lineCount > 0 && (
                      <>
                        <span className="text-[#6e7785] dark:text-[#94a3b8]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-tech text-[12px] text-[#6e7785] dark:text-[#94a3b8]">
                          {selectedFile.lineCount} lines
                        </span>
                      </>
                    )}
                    <span className="text-[#6e7785] dark:text-[#94a3b8]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-tech text-[12px] text-[#6e7785] dark:text-[#94a3b8]">
                      {formatBytes(selectedFile.byteSize)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedFile.kind === 'code' && (
                    <button
                      type="button"
                      onClick={() => handleCopyFile(selectedFile)}
                      className="inline-flex items-center gap-1.5 rounded-[12px] border border-black/[0.10] bg-black/[0.045] px-3.5 py-2 text-[12px] font-semibold text-[#12161f] hover:bg-black/[0.065] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer dark:border-white/[0.12] dark:bg-white/[0.07] dark:text-[#f1f5f9] dark:hover:bg-white/[0.09]"
                    >
                      {copiedFile === selectedFile.name ? (
                        <>
                          <Check
                            className="h-3.5 w-3.5 text-[#15803d] dark:text-[#22c55e]"
                            aria-hidden="true"
                          />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy File</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadSingleFile(selectedFile)}
                    className="inline-flex items-center gap-1.5 rounded-[12px] bg-[#12161f] px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-[#1e2433] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer dark:bg-[#f1f5f9] dark:text-[#12161f] dark:hover:bg-[#e2e8f0]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download File</span>
                  </button>
                </div>
              </div>

              <div className="border-b border-black/[0.06] bg-black/[0.025] px-5 py-3 text-[12.5px] leading-5 text-[#47505e] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#cbd5e1]">
                {selectedFile.summary}
              </div>

              {selectedFile.kind === 'image' && selectedFile.assetUrl ? (
                <div className="flex flex-col items-center justify-center gap-4 p-12">
                  <img
                    src={selectedFile.assetUrl}
                    alt="DEAT Airlines extension logo"
                    referrerPolicy="no-referrer"
                    className="h-44 w-44 rounded-[16px] border border-black/[0.10] object-contain dark:border-white/[0.12]"
                  />
                  <p className="font-tech text-[12px] text-[#6e7785] dark:text-[#94a3b8]">
                    {selectedFile.name} · Packaged inside extension root
                  </p>
                </div>
              ) : (
                <div className="max-h-[680px] overflow-auto bg-[#0a0e16] p-4 text-[#f1f5f9]">
                  <table className="w-full border-collapse font-mono text-xs leading-6">
                    <tbody>
                      {(selectedFile.content || '').split('\n').map((line, index) => (
                        <tr key={index} className="hover:bg-white/[0.04]">
                          <td className="w-12 select-none pr-4 text-right align-top tabular-nums text-[#64748b]">
                            {index + 1}
                          </td>
                          <td className="whitespace-pre text-[#f1f5f9]">{line || ' '}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {activeTab === 'guide' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="surface-card rounded-[22px] p-6">
              <h2 className="text-[17px] font-bold tracking-[-0.015em] text-[#12161f] dark:text-[#f1f5f9]">
                1. Clean upgrade steps in Chrome
              </h2>
              <p className="mt-1.5 text-[13px] leading-6 text-[#47505e] dark:text-[#cbd5e1]">
                Replace your old folder completely so Windows Defender does not keep scanning the
                deleted <code className="font-tech font-semibold">auth-observer.js</code> or{' '}
                <code className="font-tech font-semibold">auth-bridge.js</code> files.
              </p>

              <ol className="mt-5 space-y-4 text-[13px] leading-6 text-[#12161f] dark:text-[#e2e8f0]">
                <li className="flex gap-3">
                  <span className="font-tech pt-0.5 text-[12px] font-bold text-[#ee1c25]">01</span>
                  <span>
                    Click <strong>Download Extension ZIP</strong> above and extract it into a brand
                    new folder (remove any older extension folder first).
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="font-tech pt-0.5 text-[12px] font-bold text-[#ee1c25]">02</span>
                  <span>
                    Open <code className="font-tech font-semibold">chrome://extensions</code>,
                    enable <strong>Developer mode</strong>, and click <strong>Load unpacked</strong>{' '}
                    targeting the folder containing{' '}
                    <code className="font-tech font-semibold">manifest.json</code>.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="font-tech pt-0.5 text-[12px] font-bold text-[#ee1c25]">03</span>
                  <span>
                    Open the extension toolbar popup. In the Standard build, check{' '}
                    <strong>Automatically connect to my Pilops session</strong> (now genuinely
                    opt-in) and refresh your logged-in Pilops tab. In Manual Token Only mode, paste
                    your Bearer token and click <strong>Validate and save</strong>.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="font-tech pt-0.5 text-[12px] font-bold text-[#ee1c25]">04</span>
                  <span>
                    Navigate to your active flight planning page on{' '}
                    <code className="font-tech font-semibold">pilops.com</code> and click{' '}
                    <strong>DEAT Loader</strong> next to the Back and Next buttons.
                  </span>
                </li>
              </ol>
            </section>

            <section className="surface-card rounded-[22px] p-6">
              <h2 className="text-[17px] font-bold tracking-[-0.015em] text-[#12161f] dark:text-[#f1f5f9]">
                2. Handling Defender ML false positives properly
              </h2>
              <p className="mt-1.5 text-[13px] leading-6 text-[#47505e] dark:text-[#cbd5e1]">
                Microsoft Defender&apos;s <code className="font-tech font-semibold">!ml</code>{' '}
                suffix means a cloud machine-learning model flagged the archive rather than a known
                malware signature.
              </p>

              <div className="mt-5 space-y-5 text-[13px] leading-6 text-[#47505e] dark:text-[#cbd5e1]">
                <div>
                  <h3 className="font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                    Choose the Manual Token Only build if Defender still dislikes header APIs
                  </h3>
                  <p className="mt-1">
                    The Standard build replaces MAIN-world fetch/XHR monkey-patching with
                    Chrome&apos;s official <code className="font-tech font-semibold">webRequest</code>{' '}
                    API. If you want zero network observation code anywhere in the extension, switch
                    to <strong>Manual Token Only</strong> at the top of this page and export that
                    ZIP instead.
                  </p>
                </div>

                <div className="border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
                  <h3 className="font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                    Submit genuine false positives to Microsoft
                  </h3>
                  <p className="mt-1">
                    Unsigned local ZIPs containing browser extension JavaScript can still trigger
                    transient ML alerts. If Defender flags the clean package, submit the ZIP as a
                    developer false positive via Microsoft Security Intelligence at{' '}
                    <code className="font-tech font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                      microsoft.com/en-us/wdsi/filesubmission
                    </code>{' '}
                    so Microsoft updates its classifier for your extension.
                  </p>
                </div>

                <div className="border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
                  <h3 className="font-semibold text-[#12161f] dark:text-[#f1f5f9]">
                    Distribute privately via Chrome Web Store (Unlisted)
                  </h3>
                  <p className="mt-1">
                    If you share DEAT Loader with other DEAT Airlines pilots, publishing it as an
                    unlisted Chrome Web Store item lets Chrome sign and distribute the CRX directly
                    without users downloading unsigned ZIPs through SmartScreen/Defender.
                  </p>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
