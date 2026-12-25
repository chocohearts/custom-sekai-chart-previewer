import './site.css'
import { setupPwaUpdatePrompt } from './lib/pwa'

type LocalBootPayload = {
  susFile: File
  scoreFormat?: 'sus' | 'custom-score-json'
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

declare global {
  interface Window {
    __MMW_BOOT_LOCAL_PAYLOAD?: LocalBootPayload
  }
}

const appRoot = document.querySelector<HTMLDivElement>('#app')
if (!appRoot) {
  throw new Error('Missing app root.')
}
const app: HTMLDivElement = appRoot

function normalizePath(pathname: string) {
  if (pathname.endsWith('/') && pathname !== '/') {
    return pathname.slice(0, -1)
  }
  return pathname
}

const bootUrl = new URL(window.location.href)
const bootPath = normalizePath(bootUrl.pathname)
setupPwaUpdatePrompt()

function hasPreviewQuery(url: URL) {
  const keys = ['sus', 'json', 'customScoreJson', 'scoreJson', 'config', 'cfg', 'bgm', 'cover', 'offset', 'post', 'postMessage']
  return keys.some((key) => url.searchParams.has(key))
}

type NavItem = {
  href: string
  label: string
  external?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Home' },
  { href: '/upload', label: 'Load Custom Chart' },
  { href: '/preview', label: 'Preview' },
  { href: '/about', label: 'About' },
  { href: 'https://viewer.unipjsk.com/musics', label: 'Official Songs', external: true },
]

function readOptionalText(input: HTMLInputElement) {
  const trimmed = input.value.trim()
  return trimmed === '' ? null : trimmed
}

function readOptionalOffset(input: HTMLInputElement) {
  const trimmed = input.value.trim()
  if (trimmed === '') {
    return null
  }
  const parsed = Number.parseFloat(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

async function mountPreviewApp(payload?: LocalBootPayload) {
  if (payload) {
    window.__MMW_BOOT_LOCAL_PAYLOAD = payload
  }
  await import('./previewApp')
}

function renderShell(content: string, currentPath: string) {
  const links = NAV_ITEMS
    .map((item) => {
      const activeClass = !item.external && item.href === currentPath ? 'is-active' : ''
      const externalAttrs = item.external ? ' target="_blank" rel="noreferrer"' : ''
      return `<a href="${item.href}" class="nav-link ${activeClass}"${externalAttrs}>${item.label}</a>`
    })
    .join('')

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
          ${links}
        </nav>
      </aside>
      <main class="app-main">
        ${content}
      </main>
    </div>
  `

  const menuToggle = app.querySelector('#mobile-menu-toggle')
  if (menuToggle) {
    menuToggle.addEventListener('click', () => {
      const nav = app.querySelector('#sidebar-nav')
      if (nav) {
        nav.classList.toggle('is-open')
      }
    })
  }
}

function renderHomePage() {
  document.title = 'Custom SEKAI Chart Previewer | Home'
  renderShell(`
    <section class="hero">
      <img src="/assets/landing/chart.webp" alt="chart preview" />
      <div class="hero-body">
        <h1 class="hero-title">Custom SEKAI Chart Previewer</h1>
        <p class="hero-text">Supports SUS and Chart Maker custom JSON parsing, the full HUD, intro info, and effects. Load a custom chart quickly, or open the official song browser to pick a song and preview it.</p>
        <div class="home-actions">
          <a class="action-button" href="/upload">Load Custom Chart</a>
          <a class="action-button secondary" href="https://viewer.unipjsk.com/musics" target="_blank" rel="noreferrer">Preview Official Songs</a>
        </div>
      </div>
    </section>
  `, '/')
}

function renderUploadPage() {
  document.title = 'Custom SEKAI Chart Previewer | Load Custom Chart'
  renderShell(`
    <section class="upload-card">
      <h1 class="upload-title">Load Custom Chart</h1>
      <p class="upload-text">Choose a local SUS or Chart Maker custom JSON file, fill in the basic info, and go to the preview page. Files are processed only in your browser and are not uploaded to a server.</p>
      <form class="upload-form" id="upload-form">
        <div class="upload-grid">
          <div class="upload-row file">
            <label for="upload-sus">Chart File (SUS / JSON, required)</label>
            <input id="upload-sus" type="file" accept=".sus,.json,text/plain,application/json" required />
          </div>
          <div class="upload-row file">
            <label for="upload-bgm">BGM</label>
            <input id="upload-bgm" type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a,.aac,.flac" />
          </div>
          <div class="upload-row file">
            <label for="upload-cover">Jacket</label>
            <input id="upload-cover" type="file" accept="image/*" />
          </div>
          <div class="upload-row">
            <label for="upload-offset">Offset (ms)</label>
            <input id="upload-offset" type="text" inputmode="decimal" placeholder="e.g. 9000" />
          </div>
          <div class="upload-row">
            <label for="upload-diff">Difficulty</label>
            <select id="upload-diff">
              <option value="0">EASY</option>
              <option value="1">NORMAL</option>
              <option value="2">HARD</option>
              <option value="3">EXPERT</option>
              <option value="4" selected>MASTER</option>
              <option value="5">APPEND</option>
            </select>
          </div>
          <div class="upload-row wide">
            <label for="upload-title">Title</label>
            <input id="upload-title" type="text" />
          </div>
          <div class="upload-row">
            <label for="upload-lyricist">Lyrics</label>
            <input id="upload-lyricist" type="text" />
          </div>
          <div class="upload-row">
            <label for="upload-composer">Music</label>
            <input id="upload-composer" type="text" />
          </div>
          <div class="upload-row">
            <label for="upload-arranger">Arrangement</label>
            <input id="upload-arranger" type="text" />
          </div>
          <div class="upload-row">
            <label for="upload-vocal">Vocals</label>
            <input id="upload-vocal" type="text" />
          </div>
          <div class="upload-row wide">
            <label class="upload-toggle">
              <input id="upload-custom-score-info" type="checkbox" checked />
              <span>Show custom chart icon and info in the intro</span>
            </label>
          </div>
          <div class="upload-row">
            <label for="upload-score-title">Chart Title</label>
            <input id="upload-score-title" type="text" placeholder="Defaults to song title" />
          </div>
          <div class="upload-row">
            <label for="upload-score-creator">Chart Creator</label>
            <input id="upload-score-creator" type="text" />
          </div>
          <div class="upload-row wide">
            <label class="upload-toggle">
              <input id="upload-show-lock" type="checkbox" checked />
              <span>Show lock component in fullscreen (turn off for screen recording)</span>
            </label>
          </div>
        </div>
        <div class="upload-error" id="upload-error"></div>
        <div class="upload-actions">
          <a href="/preview">Open Preview Page Only</a>
          <button id="upload-submit" type="submit">Start Preview</button>
        </div>
      </form>
    </section>
  `, '/upload')

  const form = app.querySelector<HTMLFormElement>('#upload-form')!
  const susInput = app.querySelector<HTMLInputElement>('#upload-sus')!
  const bgmInput = app.querySelector<HTMLInputElement>('#upload-bgm')!
  const coverInput = app.querySelector<HTMLInputElement>('#upload-cover')!
  const offsetInput = app.querySelector<HTMLInputElement>('#upload-offset')!
  const diffInput = app.querySelector<HTMLSelectElement>('#upload-diff')!
  const titleInput = app.querySelector<HTMLInputElement>('#upload-title')!
  const lyricistInput = app.querySelector<HTMLInputElement>('#upload-lyricist')!
  const composerInput = app.querySelector<HTMLInputElement>('#upload-composer')!
  const arrangerInput = app.querySelector<HTMLInputElement>('#upload-arranger')!
  const vocalInput = app.querySelector<HTMLInputElement>('#upload-vocal')!
  const customScoreInfoInput = app.querySelector<HTMLInputElement>('#upload-custom-score-info')!
  const scoreTitleInput = app.querySelector<HTMLInputElement>('#upload-score-title')!
  const scoreCreatorInput = app.querySelector<HTMLInputElement>('#upload-score-creator')!
  const showLockInput = app.querySelector<HTMLInputElement>('#upload-show-lock')!
  const errorNode = app.querySelector<HTMLDivElement>('#upload-error')!
  const submitButton = app.querySelector<HTMLButtonElement>('#upload-submit')!

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const susFile = susInput.files?.[0]
    if (!susFile) {
      errorNode.textContent = 'Select a SUS or JSON chart file.'
      return
    }

    errorNode.textContent = ''
    submitButton.disabled = true
    submitButton.textContent = 'Entering preview…'

    const payload: LocalBootPayload = {
      susFile,
      scoreFormat: susFile.name.toLowerCase().endsWith('.json') ? 'custom-score-json' : 'sus',
      bgmFile: bgmInput.files?.[0] ?? null,
      coverFile: coverInput.files?.[0] ?? null,
      rawOffsetMs: readOptionalOffset(offsetInput),
      title: readOptionalText(titleInput),
      lyricist: readOptionalText(lyricistInput),
      composer: readOptionalText(composerInput),
      arranger: readOptionalText(arrangerInput),
      vocal: readOptionalText(vocalInput),
      difficulty: diffInput.value.trim() === '' ? null : diffInput.value.trim(),
      customScoreInfo: customScoreInfoInput.checked,
      scoreTitle: readOptionalText(scoreTitleInput),
      scoreCreator: readOptionalText(scoreCreatorInput),
      showLockControlsButton: showLockInput.checked,
    }

    history.pushState({}, '', '/preview')
    await mountPreviewApp(payload)
  })
}

function renderAboutPage() {
  document.title = 'Custom SEKAI Chart Previewer | About'
  renderShell(`
    <section class="preview-about">
      <h1>About This Project</h1>
      <p>Custom SEKAI Chart Previewer is a web port of a Project SEKAI-style SUS previewer. It includes chart preview, HUD, and intro info.</p>
      <p>Developer: <a href="https://space.bilibili.com/622551112" target="_blank" rel="noreferrer">綿菓子ウニ</a> | Repository: <a href="https://github.com/watagashi-uni/sekai-mmw-preview-web" target="_blank" rel="noreferrer">watagashi-uni/sekai-mmw-preview-web</a></p>
      <h2>Credits & Acknowledgments</h2>
      <ul class="about-list">
        <li><a href="https://github.com/crash5band/MikuMikuWorld" target="_blank" rel="noreferrer">crash5band/MikuMikuWorld</a> (MIT)</li>
        <li><a href="https://github.com/crash5band/MikuMikuWorld/blob/master/LICENSE" target="_blank" rel="noreferrer">MikuMikuWorld MIT License</a></li>
        <li><a href="https://github.com/TootieJin/pjsekai-overlay-APPEND" target="_blank" rel="noreferrer">TootieJin/pjsekai-overlay-APPEND</a> (AGPL)</li>
      </ul>
    </section>
  `, '/about')
}

async function bootstrapRouter() {
  const url = new URL(window.location.href)
  const path = normalizePath(url.pathname)

  if (path === '/preview' || hasPreviewQuery(url)) {
    document.title = 'Custom SEKAI Chart Previewer | Preview'
    if (path !== '/preview') {
      history.replaceState({}, '', `/preview${url.search}${url.hash}`)
    }
    await mountPreviewApp()
    return
  }

  if (path === '/upload') {
    renderUploadPage()
    return
  }

  if (path === '/about') {
    renderAboutPage()
    return
  }

  renderHomePage()
}

void bootstrapRouter()
