import './main.css'

import { MmwWasmPlayer } from './lib/mmwWasm'
import { convertSusToCustomScoreJson } from './lib/susToJsonWasm'
import type { PreviewRuntimeConfig, ScoreTextFormat, SessionMetadata, UrlPreviewParams, WasmPlayerSnapshot } from './lib/types'
import { normalizeOffsetMs, parseUrlPreviewParams } from './lib/url'

const defaultConfig: PreviewRuntimeConfig = {
  mirror: false,
  flickAnimation: true,
  holdAnimation: true,
  simultaneousLine: true,
  effectProfile: 0,
  noteSkin: 0,
  noteSpeed: 10.5,
  holdAlpha: 0.74,
  guideAlpha: 0.5,
  stageCover: 0,
  stageOpacity: 1,
  backgroundBrightness: 1,
  effectOpacity: 1,
  bgmVolume: 1,
  soundVolume: 1,
}

const MIN_CHART_LEAD_IN_MS = 9000
const FETCH_TIMEOUT_MS = 30000
const PREVIEW_CONFIG_STORAGE_KEY = 'preview-runtime-config'
const LOW_RESOLUTION_STORAGE_KEY = 'preview-low-resolution'
const FONT_HINT_SEEN_STORAGE_KEY = 'preview-font-hint-seen'
const MAX_RENDER_WIDTH = 1920
const MAX_RENDER_HEIGHT = 1080
const LOW_RENDER_WIDTH = 1280
const LOW_RENDER_HEIGHT = 720
const UI_REFRESH_INTERVAL_MS = 50
const CONTROLS_AUTO_HIDE_MS = 3000
const STATIC_RUNTIME_CACHE_NAME = 'mmw-static-runtime-v2'

const SOUND_URLS = {
  perfect: '/assets/mmw/sound/se_live_perfect.mp3',
  criticalTap: '/assets/mmw/sound/se_live_critical.mp3',
  flick: '/assets/mmw/sound/se_live_flick.mp3',
  flickCritical: '/assets/mmw/sound/se_live_flick_critical.mp3',
  trace: '/assets/mmw/sound/se_live_trace.mp3',
  traceCritical: '/assets/mmw/sound/se_live_trace_critical.mp3',
  tick: '/assets/mmw/sound/se_live_connect.mp3',
  tickCritical: '/assets/mmw/sound/se_live_connect_critical.mp3',
  holdLoop: '/assets/mmw/sound/se_live_long.mp3',
  holdLoopCritical: '/assets/mmw/sound/se_live_long_critical.mp3',
  allPerfect: '/assets/mmw/overlay/ap-native/all-perfect.m4a',
} as const

type BootLocalPayload = {
  susFile: File
  scoreFormat?: ScoreTextFormat
  bgmFile: File | null
  coverFile: File | null
  rawOffsetMs: number | null
  title: string | null
  lyricist: string | null
  composer: string | null
  arranger: string | null
  vocal: string | null
  difficulty: string | null
  customScoreInfo: boolean
  scoreTitle: string | null
  scoreCreator: string | null
  showLockControlsButton: boolean
}

type LocalPreviewInput = Omit<BootLocalPayload, 'showLockControlsButton'> & {
  showLockControlsButton?: boolean
}

type PostedPreviewPayload = {
  type?: string
  requestId?: string
  scoreText?: string
  scoreFormat?: ScoreTextFormat
  susText?: string
  customScoreJson?: string | Record<string, unknown>
  bgm?: string | null
  cover?: string | null
  rawOffsetMs?: number | null
  title?: string | null
  lyricist?: string | null
  composer?: string | null
  arranger?: string | null
  vocal?: string | null
  difficulty?: string | null
  customScoreInfo?: boolean
  info?: Record<string, unknown> | null
  scoreTitle?: string | null
  scoreCreator?: string | null
}

declare global {
  interface Window {
    __MMW_BOOT_LOCAL_PAYLOAD?: BootLocalPayload
  }
}

type WebkitFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

type WebkitFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

const appRoot = document.querySelector<HTMLDivElement>('#app')
if (!appRoot) {
  throw new Error('Missing app root.')
}
const app = appRoot

app.innerHTML = `
  <div class="app-layout">
    <aside class="app-sidebar">
      <div class="sidebar-header">
        <div class="sidebar-brand">Custom SEKAI Chart Previewer</div>
        <button class="mobile-menu-toggle" id="mobile-menu-toggle" aria-label="Toggle Menu">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="3" y1="12" x2="21" y2="12"></line>
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <line x1="3" y1="18" x2="21" y2="18"></line>
          </svg>
        </button>
      </div>
      <nav class="sidebar-nav" id="sidebar-nav">
        <a href="/" class="nav-link">Home</a>
        <a href="/upload" class="nav-link">Load Custom Chart</a>
        <a href="/preview" class="nav-link is-active">Preview</a>
        <a href="/about" class="nav-link">About</a>
        <a href="https://viewer.unipjsk.com/musics" target="_blank" rel="noreferrer" class="nav-link">Official Songs</a>
      </nav>
    </aside>
    <main class="app-main">
      <div class="app-shell" id="app-shell">
        <section class="preview-panel" id="preview-panel">
          <canvas class="preview-canvas" id="preview-canvas"></canvas>
          <button class="exit-fullscreen-button" id="exit-fullscreen-button" type="button" hidden title="Exit Fullscreen" aria-label="Exit Fullscreen"></button>
          <button class="lock-controls-button" id="lock-controls-button" type="button" hidden title="Lock Controls" aria-label="Lock Controls"></button>
          <div class="status-layer" id="status-layer">
            <div class="status-card">
              <div class="status-title" id="status-title">Initializing preview</div>
              <div class="status-text" id="status-text">Loading wasm module and native overlay assets…</div>
              <div class="status-progress" id="status-progress" hidden>
                <div class="status-progress-track">
                  <div class="status-progress-fill" id="status-progress-fill"></div>
                </div>
                <div class="status-progress-label" id="status-progress-label"></div>
              </div>
            </div>
          </div>
          <div class="unlock-layer" id="unlock-layer" hidden>
            <div class="unlock-card">
              <div class="status-title">The browser needs a click to start audio</div>
              <div class="status-text">After you click, the current playback request continues. BGM and key sounds stay in sync on the same timeline.</div>
              <button class="unlock-button" id="unlock-button" type="button">Start Audio</button>
            </div>
          </div>
          <div class="bgm-loading-layer" id="bgm-loading-layer" hidden>
            <div class="status-card">
              <div class="status-title">Loading song</div>
              <div class="status-text">BGM is still decoding. Please wait.</div>
            </div>
          </div>
        </section>
        <section class="controls">
          <div class="controls-row controls-row-main">
            <button id="play-toggle" type="button" class="has-icon"></button>
            <div class="time-readout" id="time-readout">00:00 / 00:00</div>
          </div>
          <div class="controls-row controls-row-progress">
            <input id="progress-input" class="timeline" type="range" min="0" max="0" step="0.001" value="0" />
          </div>
          <div class="controls-row controls-row-speed">
            <label>
              Speed
              <select id="speed-select">
                <option value="0.25">0.25x</option>
                <option value="0.5">0.5x</option>
                <option value="0.75">0.75x</option>
                <option value="1" selected>1x</option>
                <option value="1.25">1.25x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2x</option>
              </select>
            </label>
            <label class="note-speed" aria-label="noteSpeed">
              noteSpeed
              <button id="note-speed-minus-one-button" type="button" class="secondary note-speed-step" aria-label="Decrease noteSpeed by 1">-1</button>
              <button id="note-speed-minus-point-one-button" type="button" class="secondary note-speed-step" aria-label="Decrease noteSpeed by 0.1">-0.1</button>
              <output id="note-speed-output">10.5</output>
              <button id="note-speed-plus-point-one-button" type="button" class="secondary note-speed-step" aria-label="Increase noteSpeed by 0.1">+0.1</button>
              <button id="note-speed-plus-one-button" type="button" class="secondary note-speed-step" aria-label="Increase noteSpeed by 1">+1</button>
            </label>
            <label class="background-brightness" aria-label="backgroundBrightness">
              Background Brightness
              <input id="background-brightness-input" type="range" min="60" max="100" step="1" value="100" />
              <output id="background-brightness-output">100%</output>
            </label>
            <label class="alpha-control" aria-label="guideAlpha">
              Guide Opacity
              <input id="guide-alpha-input" type="range" min="0" max="100" step="1" value="50" />
              <output id="guide-alpha-output">50%</output>
            </label>
            <label class="alpha-control" aria-label="holdAlpha">
              Hold Opacity
              <input id="hold-alpha-input" type="range" min="0" max="100" step="1" value="74" />
              <output id="hold-alpha-output">74%</output>
            </label>
            <label class="audio-volume" aria-label="bgmVolume">
              BGM Volume
              <input id="bgm-volume-input" type="range" min="0" max="100" step="1" value="100" />
              <output id="bgm-volume-output">100%</output>
            </label>
            <label class="audio-volume" aria-label="soundVolume">
              Sound Volume
              <input id="sound-volume-input" type="range" min="0" max="100" step="1" value="100" />
              <output id="sound-volume-output">100%</output>
            </label>
            <label class="compact-select" aria-label="noteSkin">
              Note Skin
              <select id="note-skin-select">
                <option value="0">Notes 01</option>
                <option value="1">Notes 02</option>
              </select>
            </label>
            <label class="stage-cover" aria-label="stageCover">
              Stage Cover
              <input id="stage-cover-input" type="range" min="0" max="100" step="1" value="0" />
              <output id="stage-cover-output">0%</output>
            </label>
          </div>
          <div class="controls-row controls-row-toggle">
            <label class="toggle-control">
              <input id="low-effects-input" type="checkbox" />
              Low Effects
            </label>
            <label class="toggle-control">
              <input id="mirror-input" type="checkbox" />
              Mirror
            </label>
            <label class="toggle-control">
              <input id="simultaneous-line-input" type="checkbox" checked />
              Simultaneous Lines
            </label>
            <label class="toggle-control">
              <input id="low-resolution-input" type="checkbox" />
              Low Resolution
            </label>
          </div>
          <div class="controls-row controls-row-fullscreen">
            <button id="web-fullscreen-toggle" type="button" class="secondary has-icon" hidden title="Web Fullscreen" aria-label="Web Fullscreen"></button>
            <button id="fullscreen-toggle" type="button" class="secondary has-icon" title="Fullscreen" aria-label="Fullscreen"></button>
            <div class="ios-hint" id="ios-hint" hidden>On iPad, use Web Fullscreen</div>
          </div>
          <div class="warning-text" id="warning-text"></div>
          <div class="local-loader-panel" id="local-loader-panel" hidden>
            <div class="local-loader-title">Local Preview Mode</div>
            <div class="local-loader-text">No URL parameters found. Upload local files, fill in the fields, and click Load to preview.</div>
            <form class="local-loader-form" id="local-loader-form">
              <table class="local-loader-table">
                <tbody>
                  <tr>
                    <th><label for="local-sus-input">Chart File</label></th>
                    <td><input id="local-sus-input" type="file" accept=".sus,.json,text/plain,application/json" required /></td>
                  </tr>
                  <tr>
                    <th><label for="local-bgm-input">BGM (Optional)</label></th>
                    <td><input id="local-bgm-input" type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a,.aac,.flac" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-cover-input">Cover Art (Optional)</label></th>
                    <td><input id="local-cover-input" type="file" accept="image/*" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-offset-input">offset (ms)</label></th>
                    <td><input id="local-offset-input" type="text" inputmode="decimal" placeholder="e.g. 9000" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-difficulty-input">Difficulty</label></th>
                    <td><input id="local-difficulty-input" type="text" placeholder="0-6 or EASY/NORMAL/..." /></td>
                  </tr>
                  <tr>
                    <th><label for="local-title-input">Song Title</label></th>
                    <td><input id="local-title-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-lyricist-input">Lyricist</label></th>
                    <td><input id="local-lyricist-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-composer-input">Composer</label></th>
                    <td><input id="local-composer-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-arranger-input">Arranger</label></th>
                    <td><input id="local-arranger-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-vocal-input">Vocal</label></th>
                    <td><input id="local-vocal-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th>Custom Chart Info</th>
                    <td>
                      <label class="local-lock-toggle">
                        <input id="local-custom-score-info-input" type="checkbox" />
                        Show custom chart icon and info
                      </label>
                    </td>
                  </tr>
                  <tr>
                    <th><label for="local-score-title-input">Chart Title</label></th>
                    <td><input id="local-score-title-input" type="text" placeholder="Defaults to song title" /></td>
                  </tr>
                  <tr>
                    <th><label for="local-score-creator-input">Chart Creator</label></th>
                    <td><input id="local-score-creator-input" type="text" /></td>
                  </tr>
                  <tr>
                    <th>Fullscreen Lock Component</th>
                    <td>
                      <label class="local-lock-toggle">
                        <input id="local-show-lock-input" type="checkbox" checked />
                        Show lock component
                      </label>
                    </td>
                  </tr>
                </tbody>
              </table>
              <div class="local-loader-actions">
                <button id="local-loader-submit" type="submit">Load Local Preview</button>
              </div>
            </form>
          </div>
          <div class="attribution-line">
            Adapted from <a href="https://github.com/crash5band/MikuMikuWorld" target="_blank" rel="noreferrer">MikuMikuWorld</a> by Crash5b (MIT). Ported to browser by watagashi-uni. Project: <a href="https://github.com/watagashi-uni/sekai-mmw-preview-web" target="_blank" rel="noreferrer">sekai-mmw-preview-web</a>.
          </div>
        </section>
      </div>
    </main>
  </div>
`

const menuToggle = app.querySelector<HTMLButtonElement>('#mobile-menu-toggle')
menuToggle?.addEventListener('click', () => {
  app.querySelector('#sidebar-nav')?.classList.toggle('is-open')
})

const appShell = app.querySelector<HTMLElement>('#app-shell')!
const previewPanel = app.querySelector<HTMLElement>('#preview-panel')!
const canvas = app.querySelector<HTMLCanvasElement>('#preview-canvas')!
const exitFullscreenButton = app.querySelector<HTMLButtonElement>('#exit-fullscreen-button')!
const lockControlsButton = app.querySelector<HTMLButtonElement>('#lock-controls-button')!
const statusLayer = app.querySelector<HTMLDivElement>('#status-layer')!
const statusTitle = app.querySelector<HTMLDivElement>('#status-title')!
const statusText = app.querySelector<HTMLDivElement>('#status-text')!
const statusProgress = app.querySelector<HTMLDivElement>('#status-progress')!
const statusProgressFill = app.querySelector<HTMLDivElement>('#status-progress-fill')!
const statusProgressLabel = app.querySelector<HTMLDivElement>('#status-progress-label')!
const unlockLayer = app.querySelector<HTMLDivElement>('#unlock-layer')!
const unlockButton = app.querySelector<HTMLButtonElement>('#unlock-button')!
const bgmLoadingLayer = app.querySelector<HTMLDivElement>('#bgm-loading-layer')!
const controlsPanel = app.querySelector<HTMLElement>('.controls')!
const playToggle = app.querySelector<HTMLButtonElement>('#play-toggle')!
const timeReadout = app.querySelector<HTMLDivElement>('#time-readout')!
const progressInput = app.querySelector<HTMLInputElement>('#progress-input')!
const speedSelect = app.querySelector<HTMLSelectElement>('#speed-select')!
const noteSpeedMinusOneButton = app.querySelector<HTMLButtonElement>('#note-speed-minus-one-button')!
const noteSpeedMinusPointOneButton = app.querySelector<HTMLButtonElement>('#note-speed-minus-point-one-button')!
const noteSpeedOutput = app.querySelector<HTMLOutputElement>('#note-speed-output')!
const noteSpeedPlusPointOneButton = app.querySelector<HTMLButtonElement>('#note-speed-plus-point-one-button')!
const noteSpeedPlusOneButton = app.querySelector<HTMLButtonElement>('#note-speed-plus-one-button')!
const backgroundBrightnessInput = app.querySelector<HTMLInputElement>('#background-brightness-input')!
const backgroundBrightnessOutput = app.querySelector<HTMLOutputElement>('#background-brightness-output')!
const guideAlphaInput = app.querySelector<HTMLInputElement>('#guide-alpha-input')!
const guideAlphaOutput = app.querySelector<HTMLOutputElement>('#guide-alpha-output')!
const holdAlphaInput = app.querySelector<HTMLInputElement>('#hold-alpha-input')!
const holdAlphaOutput = app.querySelector<HTMLOutputElement>('#hold-alpha-output')!
const bgmVolumeInput = app.querySelector<HTMLInputElement>('#bgm-volume-input')!
const bgmVolumeOutput = app.querySelector<HTMLOutputElement>('#bgm-volume-output')!
const soundVolumeInput = app.querySelector<HTMLInputElement>('#sound-volume-input')!
const soundVolumeOutput = app.querySelector<HTMLOutputElement>('#sound-volume-output')!
const noteSkinSelect = app.querySelector<HTMLSelectElement>('#note-skin-select')!
const stageCoverInput = app.querySelector<HTMLInputElement>('#stage-cover-input')!
const stageCoverOutput = app.querySelector<HTMLOutputElement>('#stage-cover-output')!
const lowEffectsInput = app.querySelector<HTMLInputElement>('#low-effects-input')!
const mirrorInput = app.querySelector<HTMLInputElement>('#mirror-input')!
const simultaneousLineInput = app.querySelector<HTMLInputElement>('#simultaneous-line-input')!
const lowResolutionInput = app.querySelector<HTMLInputElement>('#low-resolution-input')!
const webFullscreenToggle = app.querySelector<HTMLButtonElement>('#web-fullscreen-toggle')!
const fullscreenToggle = app.querySelector<HTMLButtonElement>('#fullscreen-toggle')!
const iosHint = app.querySelector<HTMLDivElement>('#ios-hint')!
const warningText = app.querySelector<HTMLDivElement>('#warning-text')!
const localLoaderPanel = app.querySelector<HTMLDivElement>('#local-loader-panel')!
const localLoaderForm = app.querySelector<HTMLFormElement>('#local-loader-form')!
const localSusInput = app.querySelector<HTMLInputElement>('#local-sus-input')!
const localBgmInput = app.querySelector<HTMLInputElement>('#local-bgm-input')!
const localCoverInput = app.querySelector<HTMLInputElement>('#local-cover-input')!
const localOffsetInput = app.querySelector<HTMLInputElement>('#local-offset-input')!
const localDifficultyInput = app.querySelector<HTMLInputElement>('#local-difficulty-input')!
const localTitleInput = app.querySelector<HTMLInputElement>('#local-title-input')!
const localLyricistInput = app.querySelector<HTMLInputElement>('#local-lyricist-input')!
const localComposerInput = app.querySelector<HTMLInputElement>('#local-composer-input')!
const localArrangerInput = app.querySelector<HTMLInputElement>('#local-arranger-input')!
const localVocalInput = app.querySelector<HTMLInputElement>('#local-vocal-input')!
const localCustomScoreInfoInput = app.querySelector<HTMLInputElement>('#local-custom-score-info-input')!
const localScoreTitleInput = app.querySelector<HTMLInputElement>('#local-score-title-input')!
const localScoreCreatorInput = app.querySelector<HTMLInputElement>('#local-score-creator-input')!
const localShowLockInput = app.querySelector<HTMLInputElement>('#local-show-lock-input')!
const localLoaderSubmit = app.querySelector<HTMLButtonElement>('#local-loader-submit')!

const player = new MmwWasmPlayer()
const resizeObserver = new ResizeObserver(() => {
  applyRenderSize()
})

const ICON_EXIT_FULLSCREEN = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M6 6L18 18M18 6L6 18" />
  </svg>
`

const ICON_ENTER_FULLSCREEN = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M9 4H4v5M20 9V4h-5M15 20h5v-5M4 15v5h5" />
  </svg>
`

const ICON_WEB_FULLSCREEN = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M4 5h16v12H4zM8 19h8" />
    <path d="M9 9h6v4H9z" />
  </svg>
`

const ICON_LOCKED = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M17 9h-1V7a4 4 0 10-8 0v2H7a2 2 0 00-2 2v8a2 2 0 002 2h10a2 2 0 002-2v-8a2 2 0 00-2-2zM10 9V7a2 2 0 114 0v2h-4zM13 15.73V17a1 1 0 11-2 0v-1.27a2 2 0 112 0z" />
  </svg>
`

const ICON_UNLOCKED = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M17 9h-6V7a2 2 0 113.84-.75a1 1 0 001.92-.5A4 4 0 109 7v2H7a2 2 0 00-2 2v8a2 2 0 002 2h10a2 2 0 002-2v-8a2 2 0 00-2-2zm-5 8a2 2 0 110-4a2 2 0 010 4z" />
  </svg>
`

const ICON_PLAY = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5v14l11-7z" />
  </svg>
`

const ICON_PAUSE = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
  </svg>
`

const EMPTY_SNAPSHOT: WasmPlayerSnapshot = {
  currentTimeSec: 0,
  durationSec: 0,
  chartEndSec: 0,
  sourceOffsetSec: 0,
  effectiveLeadInSec: 9,
  audioStartDelaySec: 0,
  apStartSec: Number.POSITIVE_INFINITY,
  transportState: 'idle',
  requiresGesture: false,
  hasAudio: false,
  warnings: '',
}

let runtimeReady = false
let previewReady = false
let currentConfig = { ...defaultConfig }
let currentSnapshot: WasmPlayerSnapshot = { ...EMPTY_SNAPSHOT }
let resourceWarningMessage = ''
let sessionWarningMessage = ''
let staticResourcesPromise: Promise<void> | null = null
let pendingPlayAfterUnlock = false
let postMessageLoadSerial = 0
let postMessageLoaderInstalled = false
let pendingPostedPreviewPayload: PostedPreviewPayload | null = null
let handledPostedPreviewRequestId: string | null = null
let lastUiRefreshMs = 0
let lastTouchEndMs = 0
let isFullscreen = false
let isNativeFullscreen = false
let controlsVisible = true
let controlsLocked = false
let showLockControlsButton = true
let controlsHideTimer: number | null = null
let iosTouchGuardsCleanup: (() => void) | null = null
let isIOS = false
let isIPad = false
let lowResolutionEnabled = false
let shouldShowInitialFontHint = false
const debugErrors = (window.__MMW_DEBUG_ERRORS__ ??= [])

currentConfig = readStoredPreviewConfig()

type DownloadProgressState = {
  completedItems: number
  loadedBytes: number
  totalBytes: number
  totalItems: number
}

type FetchArrayBufferResult = {
  buffer: ArrayBuffer
  cacheHit: boolean
}

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(max, Math.max(min, value))
}

function readStoredPreviewConfig() {
  try {
    const raw = window.localStorage.getItem(PREVIEW_CONFIG_STORAGE_KEY)
    if (!raw) {
      return { ...defaultConfig }
    }
    const parsed = JSON.parse(raw) as Partial<PreviewRuntimeConfig>
    return {
      ...defaultConfig,
      mirror: parsed.mirror === true,
      flickAnimation: true,
      holdAnimation: true,
      simultaneousLine: parsed.simultaneousLine !== false,
      effectProfile: parsed.effectProfile === 1 ? 1 : 0,
      noteSkin: parsed.noteSkin === 1 ? 1 : 0,
      noteSpeed: clampNumber(parsed.noteSpeed, defaultConfig.noteSpeed, 1, 12),
      holdAlpha: clampNumber(parsed.holdAlpha, defaultConfig.holdAlpha, 0, 1),
      guideAlpha: clampNumber(parsed.guideAlpha, defaultConfig.guideAlpha, 0, 1),
      stageCover: clampNumber(parsed.stageCover, defaultConfig.stageCover, 0, 1),
      stageOpacity: defaultConfig.stageOpacity,
      backgroundBrightness: clampNumber(parsed.backgroundBrightness, defaultConfig.backgroundBrightness, 0.6, 1),
      effectOpacity: defaultConfig.effectOpacity,
      bgmVolume: clampNumber(parsed.bgmVolume, defaultConfig.bgmVolume, 0, 1),
      soundVolume: clampNumber(parsed.soundVolume, defaultConfig.soundVolume, 0, 1),
    } satisfies PreviewRuntimeConfig
  } catch {
    return { ...defaultConfig }
  }
}

function persistPreviewConfig() {
  try {
    window.localStorage.setItem(PREVIEW_CONFIG_STORAGE_KEY, JSON.stringify(currentConfig))
  } catch {
    // Ignore storage write failures.
  }
}

function pushDebugError(error: unknown) {
  const text =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.stack || error.message
        : String(error)
  debugErrors.push(text)
  if (debugErrors.length > 60) {
    debugErrors.splice(0, debugErrors.length - 60)
  }
  console.error('[preview-debug]', text)
}

window.addEventListener('error', (event) => {
  const detail = event.error instanceof Error ? event.error.stack || event.error.message : event.message
  pushDebugError(`window.error: ${detail}`)
})

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason instanceof Error ? event.reason.stack || event.reason.message : String(event.reason)
  pushDebugError(`unhandledrejection: ${reason}`)
})

function renderTextIconButton(icon: string, label: string) {
  return `<span class="btn-icon">${icon}</span><span class="btn-label">${label}</span>`
}

function buildStaticAssetManifest() {
  const assets: Array<{ key: string; url: string }> = [
    { key: 'background_overlay.png', url: '/assets/mmw/background_overlay.png' },
    { key: 'stage.png', url: '/assets/mmw/stage.png' },
    { key: 'notes.png', url: '/assets/mmw/notes.png' },
    { key: 'notes_01.png', url: '/assets/mmw/notes_01.png' },
    { key: 'notes_02.png', url: '/assets/mmw/notes_02.png' },
    { key: 'longNoteLine.png', url: '/assets/mmw/longNoteLine.png' },
    { key: 'longNoteLine_01.png', url: '/assets/mmw/longNoteLine_01.png' },
    { key: 'longNoteLine_02.png', url: '/assets/mmw/longNoteLine_02.png' },
    { key: 'touchLine_eff.png', url: '/assets/mmw/touchLine_eff.png' },
    { key: 'touchLine_eff_01.png', url: '/assets/mmw/touchLine_eff_01.png' },
    { key: 'touchLine_eff_02.png', url: '/assets/mmw/touchLine_eff_02.png' },
    { key: 'effect.png', url: '/assets/mmw/effect.png' },
    { key: 'overlay/bggen/v3/base.png', url: '/assets/mmw/overlay/bggen/v3/base.png' },
    { key: 'overlay/bggen/v3/bottom.png', url: '/assets/mmw/overlay/bggen/v3/bottom.png' },
    { key: 'overlay/bggen/v3/center_cover.png', url: '/assets/mmw/overlay/bggen/v3/center_cover.png' },
    { key: 'overlay/bggen/v3/center_mask.png', url: '/assets/mmw/overlay/bggen/v3/center_mask.png' },
    { key: 'overlay/bggen/v3/side_cover.png', url: '/assets/mmw/overlay/bggen/v3/side_cover.png' },
    { key: 'overlay/bggen/v3/side_mask.png', url: '/assets/mmw/overlay/bggen/v3/side_mask.png' },
    { key: 'overlay/bggen/v3/windows.png', url: '/assets/mmw/overlay/bggen/v3/windows.png' },
    { key: 'overlay/score/bg.png', url: '/assets/mmw/overlay/score/bg.png' },
    { key: 'overlay/score/fg.png', url: '/assets/mmw/overlay/score/fg.png' },
    { key: 'overlay/score/bar.png', url: '/assets/mmw/overlay/score/bar.png' },
    { key: 'overlay/life/v3/bg.png', url: '/assets/mmw/overlay/life/v3/bg.png' },
    { key: 'overlay/life/v3/normal.png', url: '/assets/mmw/overlay/life/v3/normal.png' },
    { key: 'overlay/combo/pt.png', url: '/assets/mmw/overlay/combo/pt.png' },
    { key: 'overlay/combo/pe.png', url: '/assets/mmw/overlay/combo/pe.png' },
    { key: 'overlay/judge/v3/1.png', url: '/assets/mmw/overlay/judge/v3/1.png' },
    { key: 'overlay/autolive.png', url: '/assets/mmw/overlay/autolive.png' },
    { key: 'overlay/start_grad.png', url: '/assets/mmw/overlay/start_grad.png' },
    { key: 'overlay/custom-score/icon.png', url: '/assets/mmw/overlay/custom-score/icon.png' },
    { key: 'overlay/ap-native/all-perfect.png', url: '/assets/mmw/overlay/ap-native/all-perfect.png' },
    { key: 'overlay/ap-native/all-perfect-line.png', url: '/assets/mmw/overlay/ap-native/all-perfect-line.png' },
    { key: 'overlay/ap-native/flare.png', url: '/assets/mmw/overlay/ap-native/flare.png' },
    { key: 'overlay/ap-native/flash.png', url: '/assets/mmw/overlay/ap-native/flash.png' },
    { key: 'overlay/ap-native/sparkle.png', url: '/assets/mmw/overlay/ap-native/sparkle.png' },
  ]

  for (const rank of ['d', 'c', 'b', 'a', 's']) {
    assets.push({ key: `overlay/score/rank/chr/${rank}.png`, url: `/assets/mmw/overlay/score/rank/chr/${rank}.png` })
    assets.push({ key: `overlay/score/rank/txt/en/${rank}.png`, url: `/assets/mmw/overlay/score/rank/txt/en/${rank}.png` })
  }

  for (const char of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'n', '+']) {
    const fileStem = char === '+' ? 'plus' : char
    const shadowStem = char === '+' ? 'splus' : `s${char}`
    assets.push({ key: `overlay/score/digit/${fileStem}.png`, url: `/assets/mmw/overlay/score/digit/${fileStem}.png` })
    assets.push({ key: `overlay/score/digit/${shadowStem}.png`, url: `/assets/mmw/overlay/score/digit/${shadowStem}.png` })
  }

  for (const char of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']) {
    assets.push({ key: `overlay/combo/p${char}.png`, url: `/assets/mmw/overlay/combo/p${char}.png` })
    assets.push({ key: `overlay/combo/b${char}.png`, url: `/assets/mmw/overlay/combo/b${char}.png` })
    assets.push({ key: `overlay/life/v3/digit/${char}.png`, url: `/assets/mmw/overlay/life/v3/digit/${char}.png` })
    assets.push({ key: `overlay/life/v3/digit/s${char}.png`, url: `/assets/mmw/overlay/life/v3/digit/s${char}.png` })
  }

  const fonts: Array<{ key: string; url: string }> = [
    { key: 'font/FOT-RodinNTLGPro-DB.ttf', url: '/assets/mmw/font/FOT-RodinNTLGPro-DB.ttf' },
    { key: 'font/FOT-RodinNTLG Pro EB.otf', url: '/assets/mmw/font/FOT-RodinNTLG Pro EB.otf' },
    { key: 'font/NotoSansCJKSC-Black.ttf', url: '/assets/mmw/font/NotoSansCJKSC-Black.ttf' },
  ]

  const sounds = Object.entries(SOUND_URLS).map(([key, url]) => ({ key, url }))
  return { assets, fonts, sounds }
}

function takeBootLocalPayload() {
  const payload = window.__MMW_BOOT_LOCAL_PAYLOAD ?? null
  delete window.__MMW_BOOT_LOCAL_PAYLOAD
  return payload
}

function detectIosDevice() {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function detectIpadDevice() {
  const ua = navigator.userAgent
  return /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function setStatus(title: string, text: string) {
  statusTitle.textContent = title
  const detail = debugErrors.length > 0 ? `\n\n${debugErrors.slice(-4).join('\n\n')}` : ''
  statusText.textContent = `${text}${detail}`
  setStatusProgress(null)
  statusLayer.hidden = false
}

function clearStatus() {
  setStatusProgress(null)
  statusLayer.hidden = true
}

function setStatusProgress(progress: DownloadProgressState | null) {
  if (!progress) {
    statusProgress.hidden = true
    statusProgressFill.style.width = '0%'
    statusProgressLabel.textContent = ''
    return
  }

  const knownTotal = progress.totalBytes > 0
  const ratio = knownTotal ? Math.min(1, progress.loadedBytes / progress.totalBytes) : progress.completedItems / Math.max(progress.totalItems, 1)
  statusProgress.hidden = false
  statusProgressFill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`
  statusProgressLabel.textContent = knownTotal
    ? `${Math.round(ratio * 100)}% · ${progress.completedItems}/${progress.totalItems} items`
    : `${progress.completedItems}/${progress.totalItems} items`
}

function formatTime(value: number) {
  const safe = Math.max(value, 0)
  const minutes = Math.floor(safe / 60)
  const seconds = Math.floor(safe % 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB']
  let size = value
  let unitIndex = 0
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024
    unitIndex += 1
  }
  return `${size >= 100 || unitIndex === 0 ? Math.round(size) : size.toFixed(1)} ${units[unitIndex]}`
}

function setLocalLoaderVisible(visible: boolean) {
  localLoaderPanel.hidden = !visible
}

function setLocalLoaderBusy(busy: boolean) {
  localLoaderSubmit.disabled = busy
  localLoaderSubmit.textContent = busy ? 'Loading…' : 'Load Local Preview'
}

function readOptionalTextInput(input: HTMLInputElement) {
  const trimmed = input.value.trim()
  return trimmed === '' ? null : trimmed
}

function readOptionalOffsetMsInput(input: HTMLInputElement) {
  const trimmed = input.value.trim()
  if (trimmed === '') {
    return null
  }
  const parsed = Number.parseFloat(trimmed)
  if (!Number.isFinite(parsed)) {
    throw new Error('offset must be a number (milliseconds).')
  }
  return parsed
}

async function fetchText(url: string) {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to load SUS: ${response.status} ${response.statusText}`)
  }
  return response.text()
}

async function readCachedArrayBuffer(url: string) {
  if (typeof window === 'undefined' || !('caches' in window)) {
    return null
  }

  try {
    const resolvedUrl = new URL(url, window.location.href)
    if (resolvedUrl.origin !== window.location.origin) {
      return null
    }

    const response = await caches.match(resolvedUrl.href)
      ?? await caches.match(resolvedUrl.href, { ignoreSearch: true })
    if (!response?.ok) {
      return null
    }
    return response.arrayBuffer()
  } catch {
    return null
  }
}

async function readArrayBufferResponse(
  url: string,
  response: Response,
  onProgress?: (loaded: number, total: number) => void,
) {
  if (typeof window !== 'undefined' && 'caches' in window && response.ok) {
    const resolvedUrl = new URL(url, window.location.href)
    if (resolvedUrl.origin === window.location.origin) {
      const clone = response.clone()
      void caches.open(STATIC_RUNTIME_CACHE_NAME).then((cache) => cache.put(resolvedUrl.href, clone)).catch(() => {
        // Ignore cache seed failures.
      })
    }
  }

  const total = Number(response.headers.get('content-length') || 0)
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    onProgress?.(buffer.byteLength, total || buffer.byteLength)
    return buffer
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (!value) {
      continue
    }
    chunks.push(value)
    loaded += value.byteLength
    onProgress?.(loaded, total)
  }

  const out = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  onProgress?.(loaded, total || loaded)
  return out.buffer
}

async function fetchArrayBufferWithSource(url: string, timeoutMs: number, onProgress?: (loaded: number, total: number) => void): Promise<FetchArrayBufferResult> {
  const cachedBuffer = await readCachedArrayBuffer(url)
  if (cachedBuffer) {
    return { buffer: cachedBuffer, cacheHit: true }
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) {
      throw new Error(`Failed to fetch resource: ${response.status} ${response.statusText}`)
    }
    return {
      buffer: await readArrayBufferResponse(url, response, onProgress),
      cacheHit: false,
    }
  } finally {
    window.clearTimeout(timer)
  }
}

async function fetchArrayBuffer(url: string, timeoutMs: number, onProgress?: (loaded: number, total: number) => void) {
  return (await fetchArrayBufferWithSource(url, timeoutMs, onProgress)).buffer
}

function toBytes(buffer: ArrayBuffer) {
  return new Uint8Array(buffer)
}

function getSessionMetadata(params: UrlPreviewParams): SessionMetadata {
  return {
    title: params.title,
    lyricist: params.lyricist,
    composer: params.composer,
    arranger: params.arranger,
    vocal: params.vocal,
    difficulty: params.difficulty,
    customScoreInfo: params.customScoreInfo,
    scoreTitle: params.scoreTitle,
    scoreCreator: params.scoreCreator,
  }
}

function composeWarningText() {
  return [resourceWarningMessage, sessionWarningMessage, currentSnapshot.warnings, ...debugErrors.slice(-2)]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' | ')
}

async function ensureStaticResourcesLoaded() {
  if (staticResourcesPromise) {
    return staticResourcesPromise
  }

  staticResourcesPromise = (async () => {
    const manifest = buildStaticAssetManifest()
    const entries = [
      ...manifest.assets.map((entry) => ({ ...entry, kind: 'asset' as const, label: 'static textures' })),
      ...manifest.fonts.map((entry) => ({ ...entry, kind: 'font' as const, label: 'font resources' })),
      ...manifest.sounds.map((entry) => ({ ...entry, kind: 'sound' as const, label: 'sound resources' })),
    ]
    const progressByUrl = new Map<string, { loaded: number; total: number }>()
    let completedItems = 0

    const updateProgress = (label: string, url: string, loaded: number, total: number) => {
      progressByUrl.set(url, { loaded, total })
      let loadedBytes = 0
      let totalBytes = 0
      for (const item of progressByUrl.values()) {
        loadedBytes += item.loaded
        totalBytes += item.total
      }
      statusText.textContent =
        totalBytes > 0
          ? `Downloading and caching ${label}. Downloaded ${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)}.`
          : `Downloading and caching ${label}.`
      setStatusProgress({
        completedItems,
        loadedBytes,
        totalBytes,
        totalItems: entries.length,
      })
    }

    const loadEntry = async (entry: (typeof entries)[number]) => {
      const result = await fetchArrayBufferWithSource(entry.url, FETCH_TIMEOUT_MS, (loaded, total) => updateProgress(entry.label, entry.url, loaded, total))
      const bytes = toBytes(result.buffer)
      completedItems += 1
      if (!result.cacheHit) {
        updateProgress(entry.label, entry.url, bytes.byteLength, bytes.byteLength)
      }
      if (entry.kind === 'asset') {
        await player.preloadAsset(entry.key, bytes)
        return
      }
      if (entry.kind === 'font') {
        await player.preloadFont(entry.key, bytes)
        return
      }
      if (entry.kind === 'sound') {
        await player.preloadSound(entry.key, bytes)
        return
      }
    }

    await Promise.all(entries.filter((entry) => entry.kind === 'asset').map(loadEntry))
    await Promise.all(entries.filter((entry) => entry.kind === 'font').map(loadEntry))
    const soundResults = await Promise.allSettled(entries.filter((entry) => entry.kind === 'sound').map(loadEntry))
    if (soundResults.some((result) => result.status === 'rejected')) {
      resourceWarningMessage = 'Some key sound resources failed to load. Sound effects may be missing.'
    }
  })()

  return staticResourcesPromise
}

function getRenderTargetSize(width: number, height: number) {
  if (width <= 0 || height <= 0) {
    return { width: 1, height: 1, dpr: 1 }
  }
  const cssWidth = Math.max(1, Math.round(width))
  const cssHeight = Math.max(1, Math.round(height))
  const maxWidth = lowResolutionEnabled ? LOW_RENDER_WIDTH : MAX_RENDER_WIDTH
  const maxHeight = lowResolutionEnabled ? LOW_RENDER_HEIGHT : MAX_RENDER_HEIGHT
  const deviceDpr =
    typeof window === 'undefined'
      ? 1
      : Math.min(Math.max(window.devicePixelRatio || 1, 1), 3)
  const dpr = Math.min(
    deviceDpr,
    Math.max(1, maxWidth / cssWidth),
    Math.max(1, maxHeight / cssHeight),
  )
  return {
    width: cssWidth,
    height: cssHeight,
    dpr,
  }
}

function applyRenderSize() {
  if (!runtimeReady) {
    return
  }
  const bounds = previewPanel.getBoundingClientRect()
  const renderSize = getRenderTargetSize(bounds.width, bounds.height)
  player.resize(renderSize.width, renderSize.height, renderSize.dpr)
}

function updateUi(force = false) {
  const nowMs = performance.now()
  if (!force && nowMs - lastUiRefreshMs < UI_REFRESH_INTERVAL_MS) {
    return
  }
  lastUiRefreshMs = nowMs

  const playState = currentSnapshot.transportState === 'playing' ? 'playing' : 'paused'
  progressInput.max = String(currentSnapshot.durationSec || 0)
  progressInput.value = String(Math.min(currentSnapshot.currentTimeSec, currentSnapshot.durationSec || currentSnapshot.currentTimeSec))
  timeReadout.textContent = `${formatTime(currentSnapshot.currentTimeSec)} / ${formatTime(currentSnapshot.durationSec)}`

  if (playToggle.dataset.state !== playState) {
    const playLabel = playState === 'playing' ? 'Pause' : 'Play'
    playToggle.innerHTML = renderTextIconButton(playState === 'playing' ? ICON_PAUSE : ICON_PLAY, playLabel)
    playToggle.title = playLabel
    playToggle.setAttribute('aria-label', playLabel)
    playToggle.dataset.state = playState
  }

  playToggle.disabled = !previewReady
  unlockLayer.hidden = !currentSnapshot.requiresGesture
  bgmLoadingLayer.hidden = true
  warningText.textContent = composeWarningText()
}

function inferScoreFormatFromFile(file: File): ScoreTextFormat {
  const name = file.name.toLowerCase()
  if (name.endsWith('.json')) {
    return 'custom-score-json'
  }
  return 'sus'
}

function getScoreUrl(params: UrlPreviewParams) {
  if (params.customScoreJson) {
    return { key: 'json', url: params.customScoreJson, format: 'custom-score-json' as const }
  }
  return { key: 'sus', url: params.sus, format: 'sus' as const }
}

function getSourceOffsetMs(params: UrlPreviewParams, scoreText: string, scoreFormat: ScoreTextFormat) {
  if (scoreFormat === 'custom-score-json') {
    return params.rawOffsetMs ?? 0
  }
  return -normalizeOffsetMs(params.rawOffsetMs, scoreText)
}

async function loadPreparedPreview(
  params: UrlPreviewParams,
  scoreText: string,
  scoreFormat: ScoreTextFormat,
  bgmBytes: Uint8Array | null,
  coverBytes: Uint8Array | null,
) {
  previewReady = false
  pendingPlayAfterUnlock = false
  sessionWarningMessage = ''

  const sourceOffsetMs = getSourceOffsetMs(params, scoreText, scoreFormat)
  const effectiveLeadInMs = Math.max(sourceOffsetMs, MIN_CHART_LEAD_IN_MS)
  let loaderScoreText = scoreText
  let loaderScoreFormat = scoreFormat

  if (scoreFormat === 'sus') {
    setStatus('Converting chart', 'Converting SUS with sus2json wasm.')
    loaderScoreText = await convertSusToCustomScoreJson(scoreText)
    loaderScoreFormat = 'custom-score-json'
  }

  setStatus('Initializing chart', `Passing ${loaderScoreFormat === 'custom-score-json' ? 'custom JSON' : 'SUS'}, background, HUD, and audio to wasm.`)
  await player.loadSession({
    scoreText: loaderScoreText,
    scoreFormat: loaderScoreFormat,
    sourceOffsetMs,
    effectiveLeadInMs,
    bgmBytes,
    coverBytes,
    metadata: getSessionMetadata(params),
  })
  player.setPreviewConfig(currentConfig)
  player.setAudioVolumes(currentConfig.bgmVolume, currentConfig.soundVolume)
  player.seek(0)
  player.pause()
  player.renderFrame()
  currentSnapshot = player.getStateSnapshot()
  previewReady = true
  clearStatus()
  updateUi(true)
}

async function loadPreviewFromUrlParams(params: UrlPreviewParams) {
  const scoreResource = getScoreUrl(params)
  const remoteResources = [
    scoreResource,
    ...(params.bgm ? [{ key: 'bgm', url: params.bgm }] : []),
    ...(params.cover ? [{ key: 'cover', url: params.cover }] : []),
  ]
  const progressByKey = new Map<string, { loaded: number; total: number }>()
  const updateRemoteProgress = (key: string, loaded: number, total: number) => {
    progressByKey.set(key, { loaded, total })
    let loadedBytes = 0
    let totalBytes = 0
    let completedItems = 0
    for (const item of progressByKey.values()) {
      loadedBytes += item.loaded
      totalBytes += item.total
      if (item.total > 0 && item.loaded >= item.total) {
        completedItems += 1
      }
    }
    setStatus('Downloading chart resources', totalBytes > 0 ? `Downloaded ${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)}.` : 'Downloading chart, BGM, and cover art…')
    setStatusProgress({
      completedItems,
      loadedBytes,
      totalBytes,
      totalItems: remoteResources.length,
    })
  }

  const bgmPromise = params.bgm
    ? fetchArrayBuffer(params.bgm, FETCH_TIMEOUT_MS, (loaded, total) => updateRemoteProgress('bgm', loaded, total))
        .then(toBytes)
        .catch((error: unknown) => {
          sessionWarningMessage = error instanceof Error ? `${error.message}. Switched to silent preview.` : 'BGM failed to load. Switched to silent preview.'
          return null
        })
    : Promise.resolve<Uint8Array | null>(null)

  const coverPromise = params.cover
    ? fetchArrayBuffer(params.cover, FETCH_TIMEOUT_MS, (loaded, total) => updateRemoteProgress('cover', loaded, total))
        .then(toBytes)
        .catch((error: unknown) => {
          sessionWarningMessage = error instanceof Error ? `${error.message}. Using default background.` : 'Cover art failed to load. Using default background.'
          return null
        })
    : Promise.resolve<Uint8Array | null>(null)

  const scorePromise = fetchArrayBuffer(scoreResource.url, FETCH_TIMEOUT_MS, (loaded, total) => updateRemoteProgress(scoreResource.key, loaded, total)).then((buffer) =>
    new TextDecoder().decode(buffer),
  )
  const [scoreText, bgmBytes, coverBytes] = await Promise.all([scorePromise, bgmPromise, coverPromise])
  await loadPreparedPreview(params, scoreText, scoreResource.format, bgmBytes, coverBytes)
}

function isPostedPreviewPayload(value: unknown): value is PostedPreviewPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const payload = value as PostedPreviewPayload
  return payload.type === 'sekai-mmw-preview:load'
}

function isPostMessagePreviewRequest(url: URL) {
  return url.searchParams.get('post') === '1' || url.searchParams.get('postMessage') === '1'
}

function announcePostMessageReady() {
  window.opener?.postMessage({ type: 'sekai-mmw-preview:ready' }, '*')
}

function resolvePostedScore(payload: PostedPreviewPayload) {
  if (typeof payload.scoreText === 'string' && payload.scoreText.trim()) {
    return {
      scoreText: payload.scoreText,
      scoreFormat: payload.scoreFormat ?? 'sus',
    }
  }
  if (typeof payload.susText === 'string' && payload.susText.trim()) {
    return {
      scoreText: payload.susText,
      scoreFormat: 'sus' as const,
    }
  }
  if (payload.customScoreJson) {
    return {
      scoreText: typeof payload.customScoreJson === 'string' ? payload.customScoreJson : JSON.stringify(payload.customScoreJson),
      scoreFormat: 'custom-score-json' as const,
    }
  }
  throw new Error('postMessage chart content is empty')
}

function pickPostedInfoText(info: Record<string, unknown> | null, keys: string[]) {
  if (!info) {
    return null
  }
  for (const key of keys) {
    const value = info[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function resolvePostedCustomScoreInfo(payload: PostedPreviewPayload) {
  const info = payload.info && typeof payload.info === 'object' && !Array.isArray(payload.info)
    ? payload.info
    : null
  const scoreTitle = payload.scoreTitle ?? pickPostedInfoText(info, ['title', 'scoreTitle', 'name'])
  const scoreCreator = payload.scoreCreator ?? pickPostedInfoText(info, ['creator', 'scoreCreator', 'author', 'userName'])
  return {
    enabled: payload.customScoreInfo === true || info !== null || !!scoreTitle || !!scoreCreator,
    scoreTitle,
    scoreCreator,
  }
}

async function fetchPostedResource(url: string | null | undefined, key: 'bgm' | 'cover') {
  if (!url) {
    return null
  }
  try {
    return await fetchArrayBuffer(url, FETCH_TIMEOUT_MS).then(toBytes)
  } catch (error) {
    sessionWarningMessage = error instanceof Error
      ? `${error.message}. ${key === 'bgm' ? 'Switched to silent preview.' : 'Using default background.'}`
      : key === 'bgm'
        ? 'BGM failed to load. Switched to silent preview.'
        : 'Cover art failed to load. Using default background.'
    return null
  }
}

async function loadPreviewFromPostedPayload(payload: PostedPreviewPayload) {
  if (!runtimeReady) {
    pendingPostedPreviewPayload = payload
    setLocalLoaderVisible(false)
    setStatus('Waiting for previewer to initialize', 'Received chart from parent page. Waiting for wasm to be ready.')
    return
  }
  if (payload.requestId && payload.requestId === handledPostedPreviewRequestId) {
    return
  }
  if (payload.requestId) {
    handledPostedPreviewRequestId = payload.requestId
  }
  const serial = ++postMessageLoadSerial
  const { scoreText, scoreFormat } = resolvePostedScore(payload)
  const customScoreInfo = resolvePostedCustomScoreInfo(payload)
  setLocalLoaderVisible(false)
  setStatus('Receiving chart', 'Receiving chart data from the parent page.')

  const params: UrlPreviewParams = {
    sus: scoreFormat === 'sus' ? 'postmessage://chart.sus' : '',
    customScoreJson: scoreFormat === 'custom-score-json' ? 'postmessage://chart.json' : null,
    bgm: payload.bgm ?? null,
    cover: payload.cover ?? null,
    rawOffsetMs: typeof payload.rawOffsetMs === 'number' ? payload.rawOffsetMs : null,
    title: payload.title ?? null,
    lyricist: payload.lyricist ?? null,
    composer: payload.composer ?? null,
    arranger: payload.arranger ?? null,
    vocal: payload.vocal ?? null,
    difficulty: payload.difficulty ?? null,
    customScoreInfo: customScoreInfo.enabled,
    scoreTitle: customScoreInfo.scoreTitle,
    scoreCreator: customScoreInfo.scoreCreator,
    description1: null,
    description2: null,
    extra: null,
  }

  setStatus('Downloading extra resources', 'Downloading BGM and cover art.')
  const [bgmBytes, coverBytes] = await Promise.all([
    fetchPostedResource(payload.bgm, 'bgm'),
    fetchPostedResource(payload.cover, 'cover'),
  ])
  if (serial !== postMessageLoadSerial) {
    return
  }
  await loadPreparedPreview(params, scoreText, scoreFormat, bgmBytes, coverBytes)
}

function installPostMessageLoader() {
  if (postMessageLoaderInstalled) {
    return
  }
  postMessageLoaderInstalled = true
  window.addEventListener('message', (event) => {
    if (event.source !== window.opener && event.source !== window.parent) {
      return
    }
    if (!isPostedPreviewPayload(event.data)) {
      return
    }
    void loadPreviewFromPostedPayload(event.data).catch((error) => {
      pushDebugError(error)
      const message = error instanceof Error ? error.message : 'Unknown error'
      currentSnapshot = { ...EMPTY_SNAPSHOT, transportState: 'error', warnings: message }
      setStatus('postMessage preview failed to load', message)
      updateUi(true)
    })
  })
  if (runtimeReady) {
    announcePostMessageReady()
  }
}

async function loadPreviewFromLocalInput(input: LocalPreviewInput) {
  const scoreFormat = input.scoreFormat ?? inferScoreFormatFromFile(input.susFile)
  const [scoreText, bgmBytes, coverBytes] = await Promise.all([
    input.susFile.text(),
    input.bgmFile ? input.bgmFile.arrayBuffer().then(toBytes) : Promise.resolve<Uint8Array | null>(null),
    input.coverFile ? input.coverFile.arrayBuffer().then(toBytes) : Promise.resolve<Uint8Array | null>(null),
  ])

  if (typeof input.showLockControlsButton === 'boolean') {
    localShowLockInput.checked = input.showLockControlsButton
    setLockControlsButtonVisibility(input.showLockControlsButton)
  }

  const params: UrlPreviewParams = {
    sus: scoreFormat === 'custom-score-json' ? '' : `local:///${encodeURIComponent(input.susFile.name || 'chart.sus')}`,
    customScoreJson: scoreFormat === 'custom-score-json' ? `local:///${encodeURIComponent(input.susFile.name || 'chart.json')}` : null,
    bgm: input.bgmFile ? `local:///${encodeURIComponent(input.bgmFile.name || 'song')}` : null,
    cover: input.coverFile ? `local:///${encodeURIComponent(input.coverFile.name || 'cover')}` : null,
    rawOffsetMs: input.rawOffsetMs,
    title: input.title,
    lyricist: input.lyricist,
    composer: input.composer,
    arranger: input.arranger,
    vocal: input.vocal,
    difficulty: input.difficulty,
    customScoreInfo: input.customScoreInfo,
    scoreTitle: input.scoreTitle,
    scoreCreator: input.scoreCreator,
    description1: null,
    description2: null,
    extra: null,
  }

  await loadPreparedPreview(params, scoreText, scoreFormat, bgmBytes, coverBytes)
}

async function handleLocalLoaderSubmit(event: SubmitEvent) {
  event.preventDefault()
  const susFile = localSusInput.files?.[0]
  if (!susFile) {
    setStatus('Missing chart file', 'Select a local SUS or custom JSON chart file.')
    return
  }

  setLocalLoaderBusy(true)
  try {
    await loadPreviewFromLocalInput({
      susFile,
      scoreFormat: inferScoreFormatFromFile(susFile),
      bgmFile: localBgmInput.files?.[0] ?? null,
      coverFile: localCoverInput.files?.[0] ?? null,
      rawOffsetMs: readOptionalOffsetMsInput(localOffsetInput),
      title: readOptionalTextInput(localTitleInput),
      lyricist: readOptionalTextInput(localLyricistInput),
      composer: readOptionalTextInput(localComposerInput),
      arranger: readOptionalTextInput(localArrangerInput),
      vocal: readOptionalTextInput(localVocalInput),
      difficulty: readOptionalTextInput(localDifficultyInput),
      customScoreInfo: localCustomScoreInfoInput.checked,
      scoreTitle: readOptionalTextInput(localScoreTitleInput),
      scoreCreator: readOptionalTextInput(localScoreCreatorInput),
      showLockControlsButton: localShowLockInput.checked,
    })
    setLocalLoaderVisible(false)
  } catch (error) {
    pushDebugError(error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    currentSnapshot = { ...EMPTY_SNAPSHOT, transportState: 'error', warnings: message }
    setStatus('Local preview failed to load', message)
    updateUi(true)
  } finally {
    setLocalLoaderBusy(false)
  }
}

function clearControlsHideTimer() {
  if (controlsHideTimer !== null) {
    window.clearTimeout(controlsHideTimer)
    controlsHideTimer = null
  }
}

function syncPseudoFullscreenViewport() {
  const visualViewport = window.visualViewport
  const viewportWidth = Math.round(visualViewport?.width ?? window.innerWidth)
  const viewportHeight = Math.round(visualViewport?.height ?? window.innerHeight)
  appShell.style.setProperty('--pseudo-fullscreen-width', `${viewportWidth}px`)
  appShell.style.setProperty('--pseudo-fullscreen-height', `${viewportHeight}px`)
}

function clearPseudoFullscreenViewport() {
  appShell.style.removeProperty('--pseudo-fullscreen-width')
  appShell.style.removeProperty('--pseudo-fullscreen-height')
}

function clearIosTouchGuards() {
  if (!iosTouchGuardsCleanup) {
    return
  }
  iosTouchGuardsCleanup()
  iosTouchGuardsCleanup = null
}

function syncBodyScrollLock() {
  const lockScroll = isFullscreen && !isNativeFullscreen
  document.body.style.overflow = lockScroll ? 'hidden' : ''
  document.documentElement.style.overflow = lockScroll ? 'hidden' : ''
  document.body.style.overscrollBehavior = lockScroll ? 'none' : ''
  document.documentElement.style.overscrollBehavior = lockScroll ? 'none' : ''
}

function syncIosTouchGuards() {
  const shouldGuardTouch = isIOS && isFullscreen && !isNativeFullscreen
  if (!shouldGuardTouch) {
    clearIosTouchGuards()
    return
  }
  if (iosTouchGuardsCleanup) {
    return
  }

  const isInteractiveTarget = (target: EventTarget | null) => {
    const element = target as HTMLElement | null
    return !!element?.closest('button, input, select, label, a')
  }

  const blockTouchMove = (event: TouchEvent) => {
    if (isInteractiveTarget(event.target)) {
      return
    }
    event.preventDefault()
  }

  const blockTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1 || isInteractiveTarget(event.target)) {
      return
    }
    if (appShell.scrollTop <= 0) {
      appShell.scrollTop = 1
    }
    if (appShell.scrollTop + appShell.clientHeight >= appShell.scrollHeight) {
      appShell.scrollTop = Math.max(1, appShell.scrollHeight - appShell.clientHeight - 1)
    }
  }

  const previousBodyTouchAction = document.body.style.touchAction
  const previousHtmlTouchAction = document.documentElement.style.touchAction
  document.body.style.touchAction = 'none'
  document.documentElement.style.touchAction = 'none'
  document.addEventListener('touchmove', blockTouchMove, { passive: false })
  appShell.addEventListener('touchstart', blockTouchStart, { passive: true })

  iosTouchGuardsCleanup = () => {
    document.removeEventListener('touchmove', blockTouchMove)
    appShell.removeEventListener('touchstart', blockTouchStart)
    document.body.style.touchAction = previousBodyTouchAction
    document.documentElement.style.touchAction = previousHtmlTouchAction
  }
}

function isRecordingControlsMode() {
  return isFullscreen && !showLockControlsButton
}

function applyFullscreenUi() {
  const recordingControlsMode = isRecordingControlsMode()
  appShell.classList.toggle('fullscreen-mode', isFullscreen)
  appShell.classList.toggle('pseudo-fullscreen-mode', isFullscreen && !isNativeFullscreen)
  exitFullscreenButton.hidden = !isFullscreen || recordingControlsMode
  lockControlsButton.hidden = !isFullscreen || !showLockControlsButton
  webFullscreenToggle.hidden = !isIOS || isFullscreen
  iosHint.hidden = !isIPad || isFullscreen
  exitFullscreenButton.innerHTML = ICON_EXIT_FULLSCREEN
  lockControlsButton.innerHTML = controlsLocked ? ICON_LOCKED : ICON_UNLOCKED
  lockControlsButton.title = controlsLocked ? 'Unlock Controls' : 'Lock Controls'
  lockControlsButton.setAttribute('aria-label', controlsLocked ? 'Unlock Controls' : 'Lock Controls')
  const shouldHideControls = isFullscreen && (recordingControlsMode ? !controlsVisible : controlsLocked || !controlsVisible)
  controlsPanel.classList.toggle('hidden-controls', shouldHideControls)
  const fullscreenLabel = isFullscreen ? 'Exit Fullscreen' : isIOS ? 'System Fullscreen' : 'Fullscreen'
  const fullscreenIcon = isFullscreen ? ICON_EXIT_FULLSCREEN : ICON_ENTER_FULLSCREEN
  fullscreenToggle.innerHTML = renderTextIconButton(fullscreenIcon, fullscreenLabel)
  fullscreenToggle.title = fullscreenLabel
  fullscreenToggle.setAttribute('aria-label', fullscreenLabel)
  webFullscreenToggle.innerHTML = renderTextIconButton(ICON_WEB_FULLSCREEN, 'Web Fullscreen')
  webFullscreenToggle.title = 'Web Fullscreen'
  webFullscreenToggle.setAttribute('aria-label', 'Web Fullscreen')
  if (isFullscreen && !isNativeFullscreen) {
    syncPseudoFullscreenViewport()
  } else {
    clearPseudoFullscreenViewport()
  }
  syncBodyScrollLock()
  syncIosTouchGuards()
}

function showControls() {
  controlsVisible = true
  applyFullscreenUi()
}

function hideControls() {
  controlsVisible = false
  applyFullscreenUi()
}

function resetControlsAutoHide() {
  if (!isFullscreen || controlsLocked) {
    return
  }
  showControls()
  clearControlsHideTimer()
  controlsHideTimer = window.setTimeout(() => {
    hideControls()
  }, CONTROLS_AUTO_HIDE_MS)
}

function exitPseudoFullscreen() {
  isNativeFullscreen = false
  isFullscreen = false
  controlsLocked = false
  controlsVisible = true
  clearControlsHideTimer()
  applyFullscreenUi()
}

function enterWebFullscreen() {
  isNativeFullscreen = false
  isFullscreen = true
  controlsVisible = showLockControlsButton
  controlsLocked = false
  syncPseudoFullscreenViewport()
  applyFullscreenUi()
  clearControlsHideTimer()
  if (showLockControlsButton) {
    resetControlsAutoHide()
  }
  applyRenderSize()
}

function syncFullscreenFromBrowser() {
  const fullscreenDocument = document as WebkitFullscreenDocument
  const fullscreenElement = document.fullscreenElement ?? fullscreenDocument.webkitFullscreenElement ?? null
  const isActive = fullscreenElement === appShell

  if (isActive) {
    isNativeFullscreen = true
    isFullscreen = true
    controlsLocked = false
    controlsVisible = showLockControlsButton
    applyFullscreenUi()
    clearControlsHideTimer()
    if (showLockControlsButton) {
      resetControlsAutoHide()
    }
    applyRenderSize()
    return
  }

  if (isNativeFullscreen) {
    try {
      screen.orientation.unlock?.()
    } catch {
      // Ignore unsupported orientation unlock.
    }
    exitPseudoFullscreen()
    applyRenderSize()
  }
}

async function enterFullscreen() {
  const fullscreenElement = appShell as WebkitFullscreenElement
  try {
    if (fullscreenElement.requestFullscreen) {
      await fullscreenElement.requestFullscreen()
    } else if (fullscreenElement.webkitRequestFullscreen) {
      await fullscreenElement.webkitRequestFullscreen()
    } else {
      throw new Error('Fullscreen API unavailable')
    }
    isNativeFullscreen = true
    isFullscreen = true
  } catch {
    isNativeFullscreen = false
    isFullscreen = true
  }

  try {
    await (screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> }).lock?.('landscape')
  } catch {
    // Ignore unsupported orientation lock.
  }

  controlsVisible = showLockControlsButton
  controlsLocked = false
  applyFullscreenUi()
  clearControlsHideTimer()
  if (showLockControlsButton) {
    resetControlsAutoHide()
  }
  applyRenderSize()
}

async function exitFullscreen() {
  try {
    screen.orientation.unlock?.()
  } catch {
    // Ignore unsupported orientation unlock.
  }

  if (isNativeFullscreen) {
    const fullscreenDocument = document as WebkitFullscreenDocument
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (fullscreenDocument.webkitFullscreenElement && fullscreenDocument.webkitExitFullscreen) {
        await fullscreenDocument.webkitExitFullscreen()
      }
    } catch {
      // Ignore native fullscreen exit error and fall back to local state reset.
    }
  }

  exitPseudoFullscreen()
  applyRenderSize()
}

function onFullscreenInteraction(event: Event) {
  if (!isFullscreen) {
    return
  }
  if (isRecordingControlsMode() && event.type === 'mousemove') {
    return
  }
  resetControlsAutoHide()
}

function onViewportChange() {
  if (!isFullscreen || isNativeFullscreen) {
    return
  }
  syncPseudoFullscreenViewport()
  applyRenderSize()
}

function setLockControlsButtonVisibility(visible: boolean) {
  showLockControlsButton = visible
  if (!showLockControlsButton) {
    controlsLocked = false
    controlsVisible = false
    clearControlsHideTimer()
  } else if (isFullscreen) {
    controlsVisible = true
  }
  applyFullscreenUi()
  if (isFullscreen && showLockControlsButton) {
    resetControlsAutoHide()
  }
}

function bindTapAction(element: HTMLElement, handler: () => void) {
  let triggeredByTouch = false
  element.addEventListener(
    'touchend',
    (event) => {
      if (event.cancelable) {
        event.preventDefault()
      }
      triggeredByTouch = true
      handler()
    },
    { passive: false },
  )
  element.addEventListener('click', () => {
    if (triggeredByTouch) {
      triggeredByTouch = false
      return
    }
    handler()
  })
}

document.addEventListener(
  'touchend',
  (event) => {
    const now = performance.now()
    if (now - lastTouchEndMs < 320) {
      if (event.cancelable) {
        event.preventDefault()
      }
    }
    lastTouchEndMs = now
  },
  { passive: false },
)

function applyNoteSpeed(nextValue: number) {
  const snapped = Math.round(nextValue * 10) / 10
  const clamped = Math.min(12, Math.max(1, snapped))
  currentConfig = {
    ...currentConfig,
    noteSpeed: clamped,
  }
  noteSpeedOutput.value = clamped.toFixed(1)
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function adjustNoteSpeed(delta: number) {
  applyNoteSpeed(currentConfig.noteSpeed + delta)
}

function applyBackgroundBrightness(percent: number) {
  const clampedPercent = Math.min(100, Math.max(60, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    backgroundBrightness: clampedPercent / 100,
  }
  backgroundBrightnessInput.value = String(clampedPercent)
  backgroundBrightnessOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyGuideAlpha(percent: number) {
  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    guideAlpha: clampedPercent / 100,
  }
  guideAlphaInput.value = String(clampedPercent)
  guideAlphaOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyHoldAlpha(percent: number) {
  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    holdAlpha: clampedPercent / 100,
  }
  holdAlphaInput.value = String(clampedPercent)
  holdAlphaOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyBgmVolume(percent: number) {
  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    bgmVolume: clampedPercent / 100,
  }
  bgmVolumeInput.value = String(clampedPercent)
  bgmVolumeOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setAudioVolumes(currentConfig.bgmVolume, currentConfig.soundVolume)
  }
}

function applySoundVolume(percent: number) {
  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    soundVolume: clampedPercent / 100,
  }
  soundVolumeInput.value = String(clampedPercent)
  soundVolumeOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setAudioVolumes(currentConfig.bgmVolume, currentConfig.soundVolume)
  }
}

function applyNoteSkin(nextSkin: number) {
  const clampedSkin = nextSkin === 1 ? 1 : 0
  currentConfig = {
    ...currentConfig,
    noteSkin: clampedSkin,
  }
  noteSkinSelect.value = String(clampedSkin)
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyStageCover(percent: number) {
  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)))
  currentConfig = {
    ...currentConfig,
    stageCover: clampedPercent / 100,
  }
  stageCoverInput.value = String(clampedPercent)
  stageCoverOutput.value = `${clampedPercent}%`
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyMirror(enabled: boolean) {
  currentConfig = {
    ...currentConfig,
    mirror: enabled,
  }
  mirrorInput.checked = enabled
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applySimultaneousLine(enabled: boolean) {
  currentConfig = {
    ...currentConfig,
    simultaneousLine: enabled,
  }
  simultaneousLineInput.checked = enabled
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

function applyLowEffects(enabled: boolean) {
  currentConfig = {
    ...currentConfig,
    effectProfile: enabled ? 1 : 0,
    effectOpacity: 1,
  }
  lowEffectsInput.checked = enabled
  persistPreviewConfig()
  if (runtimeReady) {
    player.setPreviewConfig(currentConfig)
  }
}

async function bootstrap() {
  try {
    installPostMessageLoader()
    const currentUrl = new URL(window.location.href)
    setStatus(
      'Loading MMW resources',
      shouldShowInitialFontHint
        ? 'Initializing wasm player and native overlay textures, fonts, and sounds. The first load includes large font files (about 20 MB). Please wait.'
        : 'Initializing wasm player and native overlay textures, fonts, and sounds.',
    )
    const bounds = previewPanel.getBoundingClientRect()
    const width = bounds.width || 1280
    const height = bounds.height || 720
    const renderSize = getRenderTargetSize(width, height)
    await player.init(canvas, renderSize.width, renderSize.height, renderSize.dpr)
    await ensureStaticResourcesLoaded()
    try {
      window.localStorage.setItem(FONT_HINT_SEEN_STORAGE_KEY, '1')
    } catch {
      // ignore storage failures
    }
    player.setPreviewConfig(currentConfig)
    player.setAudioVolumes(currentConfig.bgmVolume, currentConfig.soundVolume)
    runtimeReady = true
    resizeObserver.observe(previewPanel)
    applyRenderSize()
    announcePostMessageReady()

    const bootLocalPayload = takeBootLocalPayload()
    if (bootLocalPayload) {
      setLocalLoaderVisible(false)
      await loadPreviewFromLocalInput(bootLocalPayload)
      return
    }

    if (pendingPostedPreviewPayload) {
      const payload = pendingPostedPreviewPayload
      pendingPostedPreviewPayload = null
      await loadPreviewFromPostedPayload(payload)
      return
    }

    if (isPostMessagePreviewRequest(currentUrl)) {
      clearStatus()
      setLocalLoaderVisible(false)
      setStatus('Waiting for chart data', 'Waiting for the parent page to send 3D preview data.')
      updateUi(true)
      return
    }

    if ([...currentUrl.searchParams.keys()].length === 0) {
      clearStatus()
      setLocalLoaderVisible(true)
      sessionWarningMessage = 'No URL parameters found. Upload local files below.'
      updateUi(true)
      return
    }

    setLocalLoaderVisible(false)
    const params = parseUrlPreviewParams(currentUrl)
    await loadPreviewFromUrlParams(params)
  } catch (error) {
    pushDebugError(error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    currentSnapshot = { ...EMPTY_SNAPSHOT, transportState: 'error', warnings: message }
    setStatus('Preview failed to load', message)
    updateUi(true)
  }
}

function frameLoop() {
  if (runtimeReady && previewReady) {
    try {
      player.renderFrame()
      currentSnapshot = player.getStateSnapshot()
      if (currentSnapshot.transportState === 'error') {
        previewReady = false
        setStatus('Preview failed', currentSnapshot.warnings || 'Wasm preview entered error state.')
      }
    } catch (error) {
      pushDebugError(error)
      const message = error instanceof Error ? error.message : 'Unknown render error'
      previewReady = false
      currentSnapshot = { ...EMPTY_SNAPSHOT, transportState: 'error', warnings: message }
      setStatus('Preview failed', message)
    }
  }

  updateUi()
  window.requestAnimationFrame(frameLoop)
}

bindTapAction(playToggle, () => {
  void (async () => {
    if (!previewReady) {
      return
    }
    if (currentSnapshot.transportState === 'playing') {
      player.pause()
      currentSnapshot = player.getStateSnapshot()
      updateUi(true)
      return
    }
    if (currentSnapshot.durationSec > 0 && currentSnapshot.currentTimeSec >= currentSnapshot.durationSec - 0.01) {
      player.seek(0)
      player.renderFrame()
      currentSnapshot = player.getStateSnapshot()
    }
    const ok = await player.play()
    pendingPlayAfterUnlock = !ok
    currentSnapshot = player.getStateSnapshot()
    updateUi(true)
  })()
})

unlockButton.addEventListener('click', () => {
  void (async () => {
    const unlocked = await player.unlockAudio()
    if (unlocked && pendingPlayAfterUnlock) {
      await player.play()
      pendingPlayAfterUnlock = false
    }
    currentSnapshot = player.getStateSnapshot()
    updateUi(true)
  })()
})

progressInput.addEventListener('input', () => {
  if (!previewReady) {
    return
  }
  player.seek(Number(progressInput.value))
  player.renderFrame()
  currentSnapshot = player.getStateSnapshot()
  updateUi(true)
})

speedSelect.addEventListener('change', () => {
  if (!runtimeReady) {
    return
  }
  const rate = Number(speedSelect.value)
  player.setPlaybackRate(rate)
  currentSnapshot = player.getStateSnapshot()
  updateUi(true)
})

bindTapAction(noteSpeedMinusOneButton, () => {
  adjustNoteSpeed(-1)
})
bindTapAction(noteSpeedMinusPointOneButton, () => {
  adjustNoteSpeed(-0.1)
})
bindTapAction(noteSpeedPlusPointOneButton, () => {
  adjustNoteSpeed(0.1)
})
bindTapAction(noteSpeedPlusOneButton, () => {
  adjustNoteSpeed(1)
})

backgroundBrightnessInput.addEventListener('input', () => {
  applyBackgroundBrightness(Number(backgroundBrightnessInput.value))
})

guideAlphaInput.addEventListener('input', () => {
  applyGuideAlpha(Number(guideAlphaInput.value))
})

holdAlphaInput.addEventListener('input', () => {
  applyHoldAlpha(Number(holdAlphaInput.value))
})

bgmVolumeInput.addEventListener('input', () => {
  applyBgmVolume(Number(bgmVolumeInput.value))
})

soundVolumeInput.addEventListener('input', () => {
  applySoundVolume(Number(soundVolumeInput.value))
})

noteSkinSelect.addEventListener('change', () => {
  applyNoteSkin(Number(noteSkinSelect.value))
})

stageCoverInput.addEventListener('input', () => {
  applyStageCover(Number(stageCoverInput.value))
})

lowEffectsInput.addEventListener('change', () => {
  applyLowEffects(lowEffectsInput.checked)
})

mirrorInput.addEventListener('change', () => {
  applyMirror(mirrorInput.checked)
})

simultaneousLineInput.addEventListener('change', () => {
  applySimultaneousLine(simultaneousLineInput.checked)
})

lowResolutionInput.addEventListener('change', () => {
  lowResolutionEnabled = lowResolutionInput.checked
  try {
    window.localStorage.setItem(LOW_RESOLUTION_STORAGE_KEY, lowResolutionEnabled ? '1' : '0')
  } catch {
    // Ignore storage write failures.
  }
  applyRenderSize()
})

localLoaderForm.addEventListener('submit', (event) => {
  void handleLocalLoaderSubmit(event)
})

localShowLockInput.addEventListener('change', () => {
  setLockControlsButtonVisibility(localShowLockInput.checked)
})

bindTapAction(fullscreenToggle, () => {
  if (isFullscreen) {
    void exitFullscreen()
  } else {
    void enterFullscreen()
  }
})

bindTapAction(webFullscreenToggle, () => {
  if (isFullscreen && !isNativeFullscreen) {
    void exitFullscreen()
    return
  }
  if (!isFullscreen) {
    enterWebFullscreen()
  }
})

bindTapAction(exitFullscreenButton, () => {
  if (isFullscreen) {
    void exitFullscreen()
  }
})

bindTapAction(lockControlsButton, () => {
  if (!isFullscreen) {
    return
  }
  controlsLocked = !controlsLocked
  clearControlsHideTimer()
  if (controlsLocked) {
    hideControls()
  } else {
    showControls()
    resetControlsAutoHide()
  }
})

appShell.addEventListener('mousemove', onFullscreenInteraction)
appShell.addEventListener('pointerdown', onFullscreenInteraction)
appShell.addEventListener('touchstart', onFullscreenInteraction, { passive: true })
controlsPanel.addEventListener('mousemove', onFullscreenInteraction)
controlsPanel.addEventListener('pointerdown', onFullscreenInteraction)
controlsPanel.addEventListener('touchstart', onFullscreenInteraction, { passive: true })

window.addEventListener('resize', onViewportChange)
window.addEventListener('orientationchange', onViewportChange)
window.visualViewport?.addEventListener('resize', onViewportChange)
window.visualViewport?.addEventListener('scroll', onViewportChange)
document.addEventListener('fullscreenchange', syncFullscreenFromBrowser)
document.addEventListener('webkitfullscreenchange', syncFullscreenFromBrowser as EventListener)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && isFullscreen && !isNativeFullscreen) {
    event.preventDefault()
    void exitFullscreen()
  }
})
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect()
  player.dispose()
})

isIOS = detectIosDevice()
isIPad = detectIpadDevice()
appShell.classList.toggle('ios-device', isIOS)
showLockControlsButton = localShowLockInput.checked
try {
  lowResolutionEnabled = window.localStorage.getItem(LOW_RESOLUTION_STORAGE_KEY) === '1'
} catch {
  lowResolutionEnabled = false
}
lowResolutionInput.checked = lowResolutionEnabled

try {
  shouldShowInitialFontHint = window.localStorage.getItem(FONT_HINT_SEEN_STORAGE_KEY) !== '1'
} catch {
  shouldShowInitialFontHint = true
}
applyNoteSpeed(currentConfig.noteSpeed)
applyBackgroundBrightness(currentConfig.backgroundBrightness * 100)
applyGuideAlpha(currentConfig.guideAlpha * 100)
applyHoldAlpha(currentConfig.holdAlpha * 100)
applyBgmVolume(currentConfig.bgmVolume * 100)
applySoundVolume(currentConfig.soundVolume * 100)
applyNoteSkin(currentConfig.noteSkin)
applyStageCover(currentConfig.stageCover * 100)
applyMirror(currentConfig.mirror)
applySimultaneousLine(currentConfig.simultaneousLine)
applyLowEffects(currentConfig.effectProfile === 1)
playToggle.innerHTML = renderTextIconButton(ICON_PLAY, 'Play')
playToggle.dataset.state = 'paused'
applyFullscreenUi()
updateUi(true)
void bootstrap()
window.requestAnimationFrame(frameLoop)
