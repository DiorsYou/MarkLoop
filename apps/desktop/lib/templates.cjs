'use strict';

const { escapeHtml, normalizeHexColor, safeInlineJson } = require('./security.cjs');

const STICKY_ACCENTS = {
  cream: { bg: '#FDF0C4', header: '#F7E19C' },
  mint: { bg: '#D4F3E4', header: '#B9EBD3' },
  sky: { bg: '#D4ECFD', header: '#B8DFFA' },
  lilac: { bg: '#E8DDFD', header: '#D7C4FB' },
  coral: { bg: '#FCDFD8', header: '#F8C7BC' },
  paper: { bg: '#FFFDF8', header: '#F2EAD9' },
};

const PET_WIN_WIDTH = 264;
const PET_WIN_HEIGHT = 304;
const PET_CHAT_WIDTH = 284;
const PET_CHAT_HEIGHT = 368;

function isDarkHexColor(hex) {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return false;
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

function buildSplashHtml(subtitle, errorMessage, bgColor) {
  const safeSubtitle = escapeHtml(subtitle || '正在启动本地知识引擎...');
  const safeError = errorMessage ? escapeHtml(errorMessage) : '';
  const pageBg = normalizeHexColor(bgColor) || '#FAF6EC';
  const dark = isDarkHexColor(pageBg);
  const dotColor = dark ? 'rgba(255, 255, 255, 0.08)' : '#CFC7B6';
  const inkColor = dark ? '#F5F1E6' : '#1E1D1B';
  const mutedColor = dark ? '#B6B0A4' : '#5A564E';
  const cardBg = dark ? '#222429' : '#FFFDF8';
  const borderColor = dark ? '#E6DFD0' : '#1E1D1B';
  const shadowColor = dark ? '#0A0B0D' : '#1E1D1B';
  const pillBg = dark ? '#3B3424' : '#FDF0C4';
  const errBg = dark ? '#3C2321' : '#FCDFD8';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>圈圈划划</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: ${pageBg};
    background-image: radial-gradient(${dotColor} 1px, transparent 1px);
    background-size: 16px 16px;
    color: ${inkColor};
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  }
  .card {
    width: min(460px, 88vw);
    background: ${cardBg};
    border: 2.5px solid ${borderColor};
    border-radius: 16px;
    box-shadow: 5px 5px 0 ${shadowColor};
    padding: 26px 28px;
  }
  .pill {
    display: inline-block;
    padding: 4px 10px;
    border: 2px solid ${borderColor};
    border-radius: 999px;
    background: ${pillBg};
    color: ${inkColor};
    font-size: 12px;
    font-weight: 800;
    margin-bottom: 12px;
  }
  h1 {
    margin: 0 0 8px 0;
    font-size: 24px;
    font-weight: 900;
    letter-spacing: -0.02em;
  }
  p {
    margin: 0;
    font-size: 14px;
    color: ${mutedColor};
    line-height: 1.55;
  }
  .err {
    margin-top: 14px;
    padding: 10px 12px;
    background: ${errBg};
    border: 2px solid ${borderColor};
    border-radius: 10px;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
    color: ${inkColor};
  }
</style>
</head>
<body>
  <div class="card">
    <div class="pill">MarkLoop</div>
    <h1>圈圈划划</h1>
    <p>${safeSubtitle}</p>
    ${safeError ? `<div class="err">${safeError}</div>` : ''}
  </div>
</body>
</html>`;
}

/**
 * Floating Desktop Sticky HTML:
 * - Strict CSP (`default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';`)
 * - 4px non-drag top resize strip so Windows top-edge resizing works smoothly
 * - Live state updates via `window.markloopSticky.onUpdate` (no `loadURL` flash)
 * - Escaped mascot `imageDataUri`
 */
function buildStickyHtml(sticky) {
  const palette = STICKY_ACCENTS[sticky.accent] || STICKY_ACCENTS.cream;
  const isEn = sticky.locale === 'en';
  const defaultTitle = isEn ? 'Floating Sticky' : '悬浮便签';
  const safeTitle = escapeHtml(sticky.title || defaultTitle);
  const safeBody = escapeHtml(sticky.text || '');
  const htmlLang = isEn ? 'en' : 'zh-CN';
  const badgeText = isEn ? 'Desktop Sticky' : '桌面便签';
  const pinLabelOn = isEn ? '📌 Pinned' : '📌 已置顶';
  const pinTitle = isEn ? 'Toggle Always on Top' : '切换窗口置顶状态';
  const closeTitle = isEn ? 'Close floating sticky (Esc)' : '关闭悬浮便签 (Esc)';
  const footerLeft = isEn ? 'MarkLoop' : '圈圈划划 · MarkLoop';
  const footerRight = isEn ? 'Drag top bar · Esc close' : '拖动顶部移动 · Esc 关闭';
  const mascot = sticky.mascot && sticky.mascot.imageDataUri ? sticky.mascot : null;
  const safeMascotUri = mascot ? escapeHtml(mascot.imageDataUri) : '';
  const mascotToggleHideTitle = isEn ? 'Hide mini mascot' : '隐藏角落小搭档';
  const mascotTooltip = mascot
    ? [mascot.name, mascot.quote].filter(Boolean).join(' · ') || (isEn ? 'Study Buddy' : '学习小搭档')
    : '';
  const initialJson = safeInlineJson(sticky);
  const accentsJson = safeInlineJson(STICKY_ACCENTS);

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  * { box-sizing: border-box; }
  :root {
    --sticky-bg: ${palette.bg};
    --sticky-header: ${palette.header};
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--sticky-bg);
    color: #1E1D1B;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
  }
  .frame {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    border: 2px solid #1E1D1B;
    background-color: var(--sticky-bg);
    background-image: radial-gradient(rgba(30, 29, 27, 0.12) 1px, transparent 1px);
    background-size: 14px 14px;
  }
  /* 4px non-drag top margin so Windows top-edge resize handle is never swallowed by app-region: drag */
  .top-resize-strip {
    height: 4px;
    width: 100%;
    flex-shrink: 0;
    background: var(--sticky-header);
    -webkit-app-region: no-drag;
  }
  .tape-bar {
    -webkit-app-region: drag;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 9px 6px;
    background: var(--sticky-header);
    border-bottom: 2px solid #1E1D1B;
    user-select: none;
    flex-shrink: 0;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #1E1D1B;
    white-space: nowrap;
  }
  .controls {
    -webkit-app-region: no-drag;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .mascot-btn {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF8;
    color: #1E1D1B;
    font-size: 12px;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    padding: 0;
  }
  .mascot-btn.hidden {
    display: none;
  }
  .mascot-btn.off {
    opacity: 0.55;
    box-shadow: none;
  }
  .mascot-btn:hover {
    background: #FDF0C4;
  }
  .pin-btn {
    height: 24px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #1E1D1B;
    color: #FAF6EC;
    font-size: 11px;
    font-weight: 800;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    box-shadow: 1.5px 1.5px 0 rgba(30, 29, 27, 0.35);
    white-space: nowrap;
  }
  .pin-btn.unpinned {
    background: #FFFDF8;
    color: #1E1D1B;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
  }
  .pin-btn:hover {
    opacity: 0.9;
  }
  .close-btn {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF8;
    color: #1E1D1B;
    font-size: 15px;
    font-weight: 900;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    padding: 0;
  }
  .close-btn:hover {
    background: #1E1D1B;
    color: #FAF6EC;
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px;
  }
  .body.has-mascot {
    padding-bottom: 52px;
  }
  .frame.mascot-hidden .body.has-mascot {
    padding-bottom: 12px;
  }
  .title {
    margin: 0 0 8px 0;
    font-size: 15px;
    font-weight: 900;
    line-height: 1.3;
    letter-spacing: -0.01em;
    word-break: break-word;
  }
  .text {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
    color: #2A2825;
  }
  .mascot-badge {
    position: absolute;
    right: 10px;
    bottom: 31px;
    width: 42px;
    height: 42px;
    border-radius: 10px;
    border: 2px solid #1E1D1B;
    background: #FFFDF8;
    box-shadow: 2px 2px 0 #1E1D1B;
    overflow: hidden;
    z-index: 5;
    user-select: none;
    transition: transform 120ms ease;
  }
  .mascot-badge.hidden {
    display: none;
  }
  .mascot-badge:hover {
    transform: translate(-1px, -1px);
  }
  .mascot-badge img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    pointer-events: none;
  }
  .frame.mascot-hidden .mascot-badge {
    display: none;
  }
  .footer {
    padding: 5px 12px;
    border-top: 1.5px dashed rgba(30, 29, 27, 0.25);
    font-size: 10px;
    font-weight: 700;
    color: rgba(30, 29, 27, 0.65);
    display: flex;
    justify-content: space-between;
    user-select: none;
    flex-shrink: 0;
  }
</style>
</head>
<body>
  <div id="stickyFrame" class="frame">
    <div class="top-resize-strip" aria-hidden="true"></div>
    <div class="tape-bar">
      <span id="badgeEl" class="badge">${escapeHtml(badgeText)}</span>
      <div class="controls">
        <button id="mascotToggleBtn" class="mascot-btn${mascot ? '' : ' hidden'}" type="button" title="${escapeHtml(mascotToggleHideTitle)}" aria-label="${escapeHtml(mascotToggleHideTitle)}" aria-pressed="true">🐾</button>
        <button id="pinBtn" class="pin-btn" type="button" title="${escapeHtml(pinTitle)}" aria-pressed="true">${escapeHtml(pinLabelOn)}</button>
        <button id="closeBtn" class="close-btn" type="button" title="${escapeHtml(closeTitle)}" aria-label="${escapeHtml(closeTitle)}">×</button>
      </div>
    </div>
    <div id="bodyWrap" class="body${mascot ? ' has-mascot' : ''}">
      <h1 id="titleEl" class="title">${safeTitle}</h1>
      <p id="textEl" class="text">${safeBody}</p>
    </div>
    <div id="mascotBadge" class="mascot-badge${mascot ? '' : ' hidden'}" title="${escapeHtml(mascotTooltip)}"><img id="mascotImg"${mascot ? ` src="${safeMascotUri}"` : ''} alt="${escapeHtml((mascot && mascot.name) || 'Mascot')}" /></div>
    <div class="footer">
      <span id="footerLeftEl">${escapeHtml(footerLeft)}</span>
      <span id="footerRightEl">${escapeHtml(footerRight)}</span>
    </div>
  </div>
  <script>
    (function () {
      var ACCENTS = ${accentsJson};
      var state = ${initialJson};
      var pinned = true;
      var mascotVisible = true;
      var frameEl = document.getElementById('stickyFrame');
      var badgeEl = document.getElementById('badgeEl');
      var bodyWrapEl = document.getElementById('bodyWrap');
      var titleEl = document.getElementById('titleEl');
      var textEl = document.getElementById('textEl');
      var mascotBadgeEl = document.getElementById('mascotBadge');
      var mascotImgEl = document.getElementById('mascotImg');
      var mascotToggleBtn = document.getElementById('mascotToggleBtn');
      var pinBtn = document.getElementById('pinBtn');
      var closeBtn = document.getElementById('closeBtn');
      var footerLeftEl = document.getElementById('footerLeftEl');
      var footerRightEl = document.getElementById('footerRightEl');

      function getLabels(isEn) {
        return {
          defaultTitle: isEn ? 'Floating Sticky' : '悬浮便签',
          badgeText: isEn ? 'Desktop Sticky' : '桌面便签',
          pinOn: isEn ? '📌 Pinned' : '📌 已置顶',
          pinOff: isEn ? '📌 Pin' : '📌 置顶',
          pinTitle: isEn ? 'Toggle Always on Top' : '切换窗口置顶状态',
          closeTitle: isEn ? 'Close floating sticky (Esc)' : '关闭悬浮便签 (Esc)',
          footerLeft: isEn ? 'MarkLoop' : '圈圈划划 · MarkLoop',
          footerRight: isEn ? 'Drag top bar · Esc close' : '拖动顶部移动 · Esc 关闭',
          mascotHideTitle: isEn ? 'Hide mini mascot' : '隐藏角落小搭档',
          mascotShowTitle: isEn ? 'Show mini mascot' : '显示角落小搭档',
          mascotFallback: isEn ? 'Study Buddy' : '学习小搭档',
        };
      }

      function renderPinState() {
        if (!pinBtn) return;
        var labels = getLabels(state && state.locale === 'en');
        pinBtn.textContent = pinned ? labels.pinOn : labels.pinOff;
        pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pinBtn.setAttribute('title', labels.pinTitle);
        if (pinned) {
          pinBtn.classList.remove('unpinned');
        } else {
          pinBtn.classList.add('unpinned');
        }
      }

      function renderMascotVisibility() {
        var labels = getLabels(state && state.locale === 'en');
        if (!frameEl || !mascotToggleBtn) return;
        if (mascotVisible) {
          frameEl.classList.remove('mascot-hidden');
          mascotToggleBtn.classList.remove('off');
          mascotToggleBtn.setAttribute('aria-pressed', 'true');
          mascotToggleBtn.setAttribute('title', labels.mascotHideTitle);
          mascotToggleBtn.setAttribute('aria-label', labels.mascotHideTitle);
        } else {
          frameEl.classList.add('mascot-hidden');
          mascotToggleBtn.classList.add('off');
          mascotToggleBtn.setAttribute('aria-pressed', 'false');
          mascotToggleBtn.setAttribute('title', labels.mascotShowTitle);
          mascotToggleBtn.setAttribute('aria-label', labels.mascotShowTitle);
        }
      }

      function applyStickyState(next) {
        if (!next || typeof next !== 'object') return;
        state = next;
        var isEn = state.locale === 'en';
        var labels = getLabels(isEn);
        var pal = (state.accent && ACCENTS[state.accent]) || ACCENTS.cream;

        document.documentElement.lang = isEn ? 'en' : 'zh-CN';
        document.documentElement.style.setProperty('--sticky-bg', pal.bg);
        document.documentElement.style.setProperty('--sticky-header', pal.header);

        var nextTitle = (typeof state.title === 'string' && state.title.trim()) ? state.title : labels.defaultTitle;
        document.title = nextTitle;
        if (titleEl) titleEl.textContent = nextTitle;
        if (textEl) textEl.textContent = typeof state.text === 'string' ? state.text : '';
        if (badgeEl) badgeEl.textContent = labels.badgeText;
        if (footerLeftEl) footerLeftEl.textContent = labels.footerLeft;
        if (footerRightEl) footerRightEl.textContent = labels.footerRight;
        if (closeBtn) {
          closeBtn.setAttribute('title', labels.closeTitle);
          closeBtn.setAttribute('aria-label', labels.closeTitle);
        }

        var mascot = state.mascot && state.mascot.imageDataUri ? state.mascot : null;
        if (mascot && mascotImgEl && mascotBadgeEl && mascotToggleBtn && bodyWrapEl) {
          if (mascotImgEl.getAttribute('src') !== mascot.imageDataUri) {
            mascotImgEl.setAttribute('src', mascot.imageDataUri);
          }
          mascotImgEl.setAttribute('alt', mascot.name || 'Mascot');
          var tip = [mascot.name, mascot.quote].filter(Boolean).join(' · ') || labels.mascotFallback;
          mascotBadgeEl.setAttribute('title', tip);
          mascotBadgeEl.classList.remove('hidden');
          mascotToggleBtn.classList.remove('hidden');
          bodyWrapEl.classList.add('has-mascot');
        } else if (mascotBadgeEl && mascotToggleBtn && bodyWrapEl) {
          mascotBadgeEl.classList.add('hidden');
          mascotToggleBtn.classList.add('hidden');
          bodyWrapEl.classList.remove('has-mascot');
          if (mascotImgEl && mascotImgEl.hasAttribute('src')) {
            mascotImgEl.removeAttribute('src');
          }
        }

        if (typeof next.pinned === 'boolean') {
          pinned = next.pinned;
        }
        renderPinState();
        renderMascotVisibility();
      }

      function closeSelf() {
        if (window.markloopSticky && typeof window.markloopSticky.close === 'function') {
          window.markloopSticky.close().catch(function () { window.close(); });
        } else {
          window.close();
        }
      }

      if (mascotToggleBtn && frameEl) {
        mascotToggleBtn.addEventListener('click', function () {
          mascotVisible = !mascotVisible;
          renderMascotVisibility();
        });
      }

      if (pinBtn) {
        pinBtn.addEventListener('click', function () {
          var next = !pinned;
          if (window.markloopSticky && typeof window.markloopSticky.setAlwaysOnTop === 'function') {
            window.markloopSticky.setAlwaysOnTop(next).then(function (res) {
              pinned = res && typeof res.pinned === 'boolean' ? res.pinned : next;
              renderPinState();
            }).catch(function () {
              pinned = next;
              renderPinState();
            });
          } else {
            pinned = next;
            renderPinState();
          }
        });
      }

      if (closeBtn) {
        closeBtn.addEventListener('click', closeSelf);
      }

      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeSelf();
        }
      });

      if (window.markloopSticky && typeof window.markloopSticky.onUpdate === 'function') {
        window.markloopSticky.onUpdate(function (nextSticky) {
          applyStickyState(nextSticky);
        });
      }

      applyStickyState(state);
    })();
  </script>
</body>
</html>`;
}

/**
 * Frameless Transparent Desktop Pet HTML:
 * - Strict CSP (`default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';`)
 * - Always interactive (`setIgnoreMouseEvents(false)` in main.cjs so drags/pokes/right-click never fall through on Windows)
 * - Continuous lively idle float + organic micro-motions (paused ONLY on OS suspend/lock via `powerMonitor`)
 * - Opt-in AI interactive chat box & AI poke routed strictly through `window.petBridge.sendChat` IPC
 */
function buildDesktopPetHtml(initialState) {
  const isEn = initialState.locale === 'en';
  const htmlLang = isEn ? 'en' : 'zh-CN';
  const initialJson = safeInlineJson(initialState);
  const safeInitialImg = initialState.imageDataUri ? escapeHtml(initialState.imageDataUri) : '';

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<title>${escapeHtml(initialState.name || 'MarkLoop Pet')}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: transparent !important;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
    color: #1E1D1B;
  }
  .pet-root {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    padding: 6px 8px 6px 8px;
  }
  .bubble-slot {
    width: 100%;
    flex: 1 1 auto;
    min-height: 112px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 10px;
    pointer-events: none;
  }
  .speech-bubble {
    position: relative;
    max-width: 244px;
    padding: 0;
    border-radius: 12px;
    border: 2px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 3px 3px 0 #1E1D1B;
    font-size: 12px;
    line-height: 1.42;
    font-weight: 600;
    color: #1E1D1B;
    text-align: center;
    cursor: pointer;
    pointer-events: auto;
    opacity: 0;
    transform: translateY(6px) scale(0.92);
    transition: opacity 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    visibility: hidden;
    overflow: visible;
  }
  .pet-root.chat-expanded .speech-bubble {
    max-width: 264px;
  }
  .speech-bubble.long-reply {
    text-align: left;
  }
  .bubble-body {
    padding: 7px 10px;
    max-height: 106px;
    overflow-y: auto;
    overflow-x: hidden;
    border-radius: 10px;
    word-break: break-word;
  }
  .pet-root.chat-expanded .bubble-body {
    max-height: 120px;
  }
  .bubble-body::-webkit-scrollbar {
    width: 4px;
    background: transparent;
  }
  .bubble-body::-webkit-scrollbar-track {
    background: transparent;
  }
  .bubble-body::-webkit-scrollbar-thumb {
    background: rgba(30, 29, 27, 0.28);
    border-radius: 999px;
  }
  .bubble-body::-webkit-scrollbar-thumb:hover {
    background: rgba(30, 29, 27, 0.45);
  }
  .speech-bubble.visible {
    opacity: 1;
    transform: translateY(0) scale(1);
    visibility: visible;
  }
  .speech-bubble::before {
    content: "";
    position: absolute;
    left: 50%;
    bottom: -9px;
    transform: translateX(-50%);
    border-width: 8px 7px 0 7px;
    border-style: solid;
    border-color: #1E1D1B transparent transparent transparent;
    pointer-events: none;
  }
  .speech-bubble::after {
    content: "";
    position: absolute;
    left: 50%;
    bottom: -6px;
    transform: translateX(-50%);
    border-width: 6px 5px 0 5px;
    border-style: solid;
    border-color: #FFFDF7 transparent transparent transparent;
    pointer-events: none;
  }
  .bubble-text {
    display: block;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .pet-interactive {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    width: 100%;
    flex-shrink: 0;
  }
  .pet-stage {
    position: relative;
    width: 128px;
    height: 128px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    touch-action: none;
  }
  .pet-root.dragging .pet-stage {
    cursor: grabbing;
  }
  .pet-avatar,
  .pet-fallback {
    width: 128px;
    height: 128px;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    filter: drop-shadow(0 4px 6px rgba(30, 29, 27, 0.28));
    animation: petFloat 3.2s ease-in-out infinite;
    transform-origin: center bottom;
    will-change: transform;
  }
  .pet-root.anim-paused .pet-avatar,
  .pet-root.anim-paused .pet-fallback {
    animation-play-state: paused;
    will-change: auto;
  }
  .pet-avatar {
    object-fit: contain;
    display: block;
  }
  .pet-avatar.hidden,
  .pet-fallback.hidden {
    display: none;
  }
  .pet-stage.poked .pet-avatar,
  .pet-stage.poked .pet-fallback {
    animation: petPoke 460ms cubic-bezier(0.22, 1, 0.36, 1) 1;
    animation-play-state: running;
    will-change: transform;
  }
  .pet-stage.micro-tilt .pet-avatar,
  .pet-stage.micro-tilt .pet-fallback {
    animation: petTilt 680ms ease-in-out 1;
    animation-play-state: running;
    will-change: transform;
  }
  .pet-stage.micro-hop .pet-avatar,
  .pet-stage.micro-hop .pet-fallback {
    animation: petHop 620ms cubic-bezier(0.22, 1, 0.36, 1) 1;
    animation-play-state: running;
    will-change: transform;
  }
  .pet-stage.micro-wiggle .pet-avatar,
  .pet-stage.micro-wiggle .pet-fallback {
    animation: petWiggle 560ms ease-in-out 1;
    animation-play-state: running;
    will-change: transform;
  }
  .mood-spark {
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 16px;
    line-height: 1;
    pointer-events: none;
    opacity: 0;
    transform: scale(0.7);
    transition: opacity 180ms ease, transform 180ms ease;
    filter: drop-shadow(0 1px 1px rgba(30, 29, 27, 0.35));
  }
  .mood-spark.visible {
    opacity: 1;
    transform: scale(1);
  }
  @keyframes petFloat {
    0%, 100% { transform: translateY(0px) rotate(0deg); }
    35% { transform: translateY(-5px) rotate(1.2deg); }
    70% { transform: translateY(-2.5px) rotate(-0.9deg); }
  }
  @keyframes petPoke {
    0% { transform: scale(1, 1) translateY(0px); }
    22% { transform: scale(1.12, 0.88) translateY(4px); }
    52% { transform: scale(0.93, 1.09) translateY(-10px); }
    78% { transform: scale(1.04, 0.96) translateY(1px); }
    100% { transform: scale(1, 1) translateY(0px); }
  }
  @keyframes petTilt {
    0%, 100% { transform: translateY(0px) rotate(0deg); }
    30% { transform: translateY(-3px) rotate(-6.5deg); }
    68% { transform: translateY(-2px) rotate(4.5deg); }
  }
  @keyframes petHop {
    0%, 100% { transform: translateY(0px) scale(1, 1); }
    24% { transform: translateY(-9px) scale(0.96, 1.06); }
    48% { transform: translateY(1px) scale(1.05, 0.95); }
    72% { transform: translateY(-5px) scale(0.98, 1.03); }
  }
  @keyframes petWiggle {
    0%, 100% { transform: translateX(0px) rotate(0deg); }
    22% { transform: translateX(-3px) rotate(-4.5deg); }
    50% { transform: translateX(3px) rotate(4.5deg); }
    78% { transform: translateX(-1.5px) rotate(-2deg); }
  }
  .foot-strip {
    position: relative;
    height: 28px;
    margin-top: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
  }
  .timer-pill {
    display: none;
    align-items: center;
    gap: 4px;
    padding: 2px 9px;
    border-radius: 999px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 2px 2px 0 #1E1D1B;
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    color: #1E1D1B;
    white-space: nowrap;
    transition: opacity 150ms ease;
  }
  .timer-pill.active {
    display: inline-flex;
  }
  .hover-bar {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    opacity: 0;
    pointer-events: none;
    transform: translateY(4px);
    transition: opacity 150ms ease, transform 150ms ease;
  }
  .pet-interactive:hover .hover-bar,
  .pet-root.chat-expanded .hover-bar {
    opacity: 1;
    pointer-events: auto;
    transform: translateY(0);
  }
  .pet-interactive:hover .timer-pill.active,
  .pet-root.chat-expanded .timer-pill.active {
    opacity: 0;
    pointer-events: none;
  }
  .pet-root.dragging .hover-bar {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .pill-btn {
    height: 22px;
    padding: 0 7px;
    border-radius: 999px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF7;
    color: #1E1D1B;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 90ms ease, background 120ms ease;
    white-space: nowrap;
  }
  .pill-btn:hover {
    background: #FDF0C4;
    transform: translate(-0.5px, -0.5px);
  }
  .pill-btn.active {
    background: #E8DDFD;
  }
  .pill-btn:active {
    transform: translate(1px, 1px);
    box-shadow: none;
  }
  .pill-btn.hidden {
    display: none;
  }
  .pet-chat-bar {
    display: none;
    width: 100%;
    margin-top: 6px;
    padding: 5px 6px;
    border-radius: 12px;
    border: 2px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 3px 3px 0 #1E1D1B;
    align-items: center;
    gap: 5px;
  }
  .pet-root.chat-expanded .pet-chat-bar {
    display: flex;
  }
  .pet-chat-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 26px;
    border: 1.5px solid rgba(30, 29, 27, 0.35);
    border-radius: 8px;
    background: #FAF6EC;
    color: #1E1D1B;
    padding: 0 8px;
    font-size: 12px;
    font-family: inherit;
    outline: none;
    user-select: text;
    -webkit-user-select: text;
  }
  .pet-chat-input:focus {
    border-color: #1E1D1B;
    background: #FFFFFF;
  }
  .pet-chat-send {
    height: 26px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1.5px solid #1E1D1B;
    background: #FDF0C4;
    color: #1E1D1B;
    font-size: 11px;
    font-weight: 800;
    cursor: pointer;
    box-shadow: 1.5px 1.5px 0 #1E1D1B;
    flex-shrink: 0;
  }
  .pet-chat-send:hover:not(:disabled) {
    background: #F7E19C;
  }
  .pet-chat-send:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .pet-chat-close {
    width: 22px;
    height: 26px;
    padding: 0;
    border-radius: 7px;
    border: 1.5px solid #1E1D1B;
    background: #FFFDF7;
    color: #1E1D1B;
    font-size: 13px;
    font-weight: 900;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
  }
  .pet-chat-close:hover {
    background: #FCDFD8;
  }
</style>
</head>
<body>
  <div id="petRoot" class="pet-root">
    <div class="bubble-slot">
      <div id="speechBubble" class="speech-bubble" role="status" aria-live="polite">
        <div id="bubbleBody" class="bubble-body">
          <span id="bubbleText" class="bubble-text"></span>
        </div>
      </div>
    </div>
    <div id="petInteractive" class="pet-interactive">
      <div id="petStage" class="pet-stage">
        <span id="moodSpark" class="mood-spark" aria-hidden="true"></span>
        <img id="petAvatar" class="pet-avatar${initialState.imageDataUri ? '' : ' hidden'}" draggable="false"${safeInitialImg ? ` src="${safeInitialImg}"` : ''} alt="${escapeHtml(initialState.name)}" />
        <div id="petFallbackSvg" class="pet-fallback${initialState.imageDataUri ? ' hidden' : ''}" aria-hidden="true">
          <svg width="108" height="108" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="14" y="16" width="84" height="84" rx="28" fill="#1E1D1B" opacity="0.92" />
            <rect x="10" y="12" width="84" height="84" rx="28" fill="#FFFDF7" stroke="#1E1D1B" stroke-width="3.5" />
            <rect x="17" y="19" width="70" height="70" rx="22" stroke="#1E1D1B" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.32" />
            <path d="M52 24 C55 39 63 47 78 50 C63 53 55 61 52 76 C49 61 41 53 26 50 C41 47 49 39 52 24 Z" fill="#FDF0C4" stroke="#1E1D1B" stroke-width="3" stroke-linejoin="round" />
            <circle cx="46" cy="49" r="2.6" fill="#1E1D1B" />
            <circle cx="58" cy="49" r="2.6" fill="#1E1D1B" />
            <path d="M49 55 Q52 58 55 55" stroke="#1E1D1B" stroke-width="2.2" stroke-linecap="round" fill="none" />
            <circle cx="41.5" cy="53" r="2.6" fill="#F8C7BC" />
            <circle cx="62.5" cy="53" r="2.6" fill="#F8C7BC" />
            <path d="M77 25 L79 31 L85 33 L79 35 L77 41 L75 35 L69 33 L75 31 Z" fill="#E8DDFD" stroke="#1E1D1B" stroke-width="2" stroke-linejoin="round" />
            <path d="M29 68 L30.5 72 L34.5 73.5 L30.5 75 L29 79 L27.5 75 L23.5 73.5 L27.5 72 Z" fill="#D4F3E4" stroke="#1E1D1B" stroke-width="1.8" stroke-linejoin="round" />
          </svg>
        </div>
      </div>
      <div class="foot-strip">
        <span id="timerPill" class="timer-pill"></span>
        <div id="hoverBar" class="hover-bar">
          <button id="btnChat" class="pill-btn" type="button"></button>
          <button id="btnMain" class="pill-btn" type="button"></button>
          <button id="btnSwap" class="pill-btn" type="button"></button>
          <button id="btnHide" class="pill-btn" type="button"></button>
        </div>
      </div>
      <form id="petChatBar" class="pet-chat-bar" autocomplete="off">
        <input id="petChatInput" class="pet-chat-input" type="text" maxlength="240" />
        <button id="petChatSend" class="pet-chat-send" type="submit"></button>
        <button id="petChatClose" class="pet-chat-close" type="button">×</button>
      </form>
    </div>
  </div>
  <script>
    (function () {
      var state = ${initialJson};
      var rootEl = document.getElementById('petRoot');
      var bubbleEl = document.getElementById('speechBubble');
      var bubbleBodyEl = document.getElementById('bubbleBody');
      var bubbleTextEl = document.getElementById('bubbleText');
      var stageEl = document.getElementById('petStage');
      var avatarEl = document.getElementById('petAvatar');
      var fallbackEl = document.getElementById('petFallbackSvg');
      var sparkEl = document.getElementById('moodSpark');
      var timerPillEl = document.getElementById('timerPill');
      var btnChat = document.getElementById('btnChat');
      var btnMain = document.getElementById('btnMain');
      var btnSwap = document.getElementById('btnSwap');
      var btnHide = document.getElementById('btnHide');
      var chatBarEl = document.getElementById('petChatBar');
      var chatInputEl = document.getElementById('petChatInput');
      var chatSendEl = document.getElementById('petChatSend');
      var chatCloseEl = document.getElementById('petChatClose');

      var bubbleTimer = null;
      var pokeTimer = null;
      var microAnimTimer = null;
      var microClearTimer = null;
      var powerPaused = false;
      var chatExpanded = false;
      var chatInFlight = false;
      var lastAiPokeAt = 0;
      var bubbleOpensSettings = false;
      var chatHistory = [];
      var quoteIdx = -1;
      var lastBubbleShown = '';
      var pointerActive = false;

      function syncAnimationPause() {
        if (powerPaused) {
          rootEl.classList.add('anim-paused');
        } else {
          rootEl.classList.remove('anim-paused');
        }
      }

      function scheduleNextMicroMotion() {
        if (microAnimTimer) clearTimeout(microAnimTimer);
        var delay = 7000 + Math.floor(Math.random() * 5000);
        microAnimTimer = setTimeout(function () {
          if (!powerPaused && !pointerActive && !stageEl.classList.contains('poked')) {
            var kinds = ['micro-tilt', 'micro-hop', 'micro-wiggle'];
            var chosen = kinds[Math.floor(Math.random() * kinds.length)];
            stageEl.classList.remove('micro-tilt', 'micro-hop', 'micro-wiggle');
            void stageEl.offsetWidth;
            stageEl.classList.add(chosen);
            if (microClearTimer) clearTimeout(microClearTimer);
            microClearTimer = setTimeout(function () {
              stageEl.classList.remove('micro-tilt', 'micro-hop', 'micro-wiggle');
            }, 720);
          }
          scheduleNextMicroMotion();
        }, delay);
      }

      function scheduleBubbleHide(durationMs) {
        if (bubbleTimer) clearTimeout(bubbleTimer);
        var ms = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 5500;
        bubbleTimer = setTimeout(function () {
          if (chatExpanded && document.activeElement === chatInputEl && chatInputEl.value.trim().length > 0) {
            scheduleBubbleHide(6000);
            return;
          }
          bubbleEl.classList.remove('visible');
          bubbleOpensSettings = false;
        }, ms);
      }

      function showBubble(text, opts) {
        var clean = typeof text === 'string' ? text.trim() : '';
        if (!clean) return;
        var options = opts || {};
        bubbleOpensSettings = Boolean(options.openSettingsOnClick);
        bubbleTextEl.textContent = clean;
        bubbleEl.classList.toggle('long-reply', clean.length > 34 || clean.indexOf('\\n') !== -1);
        bubbleEl.classList.add('visible');
        if (bubbleBodyEl) bubbleBodyEl.scrollTop = 0;
        lastBubbleShown = clean;
        scheduleBubbleHide(options.durationMs || 5500);
      }

      function hideBubble() {
        if (bubbleTimer) {
          clearTimeout(bubbleTimer);
          bubbleTimer = null;
        }
        bubbleEl.classList.remove('visible');
        bubbleOpensSettings = false;
      }

      function triggerPokeAnimation() {
        stageEl.classList.remove('poked', 'micro-tilt', 'micro-hop', 'micro-wiggle');
        void stageEl.offsetWidth;
        stageEl.classList.add('poked');
        if (pokeTimer) clearTimeout(pokeTimer);
        pokeTimer = setTimeout(function () {
          stageEl.classList.remove('poked');
        }, 480);
      }

      function pickNextQuote() {
        var list = Array.isArray(state.quotes) && state.quotes.length > 0 ? state.quotes : [];
        if (list.length === 0) return state.name || '';
        quoteIdx = (quoteIdx + 1) % list.length;
        return list[quoteIdx];
      }

      function updateSpark(mood) {
        var icon = '';
        if (mood === 'celebrate') icon = '✨';
        else if (mood === 'thinking') icon = '💭';
        else if (mood === 'focus_done') icon = '🎉';
        else if (mood === 'encourage') icon = '💪';
        else if (mood === 'error') icon = '⚡';
        sparkEl.textContent = icon;
        if (icon) sparkEl.classList.add('visible');
        else sparkEl.classList.remove('visible');
      }

      function pushHistory(role, content) {
        var clean = typeof content === 'string' ? content.trim().slice(0, 300) : '';
        if (!clean) return;
        chatHistory.push({ role: role, content: clean });
        if (chatHistory.length > 12) {
          chatHistory = chatHistory.slice(-12);
        }
      }

      function setChatBoxOpen(nextOpen) {
        var target = Boolean(nextOpen);
        if (chatExpanded === target) {
          if (target && chatInputEl) chatInputEl.focus();
          return;
        }
        chatExpanded = target;
        rootEl.classList.toggle('chat-expanded', chatExpanded);
        btnChat.classList.toggle('active', chatExpanded);
        if (window.petBridge && typeof window.petBridge.setChatExpanded === 'function') {
          window.petBridge.setChatExpanded(chatExpanded).then(function () {
            if (chatExpanded && chatInputEl) {
              setTimeout(function () {
                if (chatExpanded && chatInputEl) chatInputEl.focus();
              }, 30);
            }
          }).catch(function () {});
        } else if (chatExpanded && chatInputEl) {
          chatInputEl.focus();
        }
      }

      function updateChatButtonState() {
        var isEn = state && state.locale === 'en';
        chatSendEl.disabled = chatInFlight;
        chatSendEl.textContent = chatInFlight ? '...' : (isEn ? 'Send' : '发送');
        chatInputEl.placeholder = isEn ? 'Say hi to your study pet...' : '和桌宠聊两句…';
        chatCloseEl.setAttribute('title', isEn ? 'Collapse chat (Esc)' : '收起输入框 (Esc)');
      }

      function applyState(next, isInitial) {
        var prevId = state ? state.id : '';
        var prevMood = state ? state.mood : 'idle';
        state = next || state;
        var isEn = state.locale === 'en';
        document.documentElement.lang = isEn ? 'en' : 'zh-CN';
        document.title = state.name || 'MarkLoop Pet';

        if (state.imageDataUri) {
          if (avatarEl.getAttribute('src') !== state.imageDataUri) {
            avatarEl.setAttribute('src', state.imageDataUri);
          }
          avatarEl.classList.remove('hidden');
          if (fallbackEl) fallbackEl.classList.add('hidden');
        } else {
          if (avatarEl.hasAttribute('src')) {
            avatarEl.removeAttribute('src');
          }
          avatarEl.classList.add('hidden');
          if (fallbackEl) fallbackEl.classList.remove('hidden');
        }
        avatarEl.setAttribute('alt', state.name || 'Desktop Pet');
        stageEl.setAttribute(
          'title',
          isEn
            ? (state.name || 'Desktop Pet') + ' · Click to poke · Drag to move · Double-click for MarkLoop'
            : (state.name || '桌宠') + ' · 点我戳一戳 · 拖拽移动 · 双击唤回主窗'
        );

        btnChat.textContent = isEn ? 'Chat' : '聊两句';
        btnMain.textContent = isEn ? 'Main' : '主窗';
        btnSwap.textContent = isEn ? 'Swap' : '换只';
        btnHide.textContent = isEn ? 'Hide' : '收起';
        var canSwap = Array.isArray(state.availableMascots) && state.availableMascots.length > 1;
        btnSwap.classList.toggle('hidden', !canSwap);
        updateChatButtonState();

        if (!state.aiEnabled && chatExpanded) {
          setChatBoxOpen(false);
        }

        if (state.focusTimerText) {
          timerPillEl.textContent = '⏱ ' + state.focusTimerText;
          timerPillEl.classList.add('active');
        } else {
          timerPillEl.textContent = '';
          timerPillEl.classList.remove('active');
        }

        updateSpark(state.mood);

        if (state.bubbleText && (isInitial || state.bubbleText !== lastBubbleShown || prevId !== state.id || prevMood !== state.mood)) {
          showBubble(state.bubbleText, { durationMs: state.bubbleText.length > 36 ? 12000 : 5500 });
          if (!isInitial && (state.mood === 'celebrate' || state.mood === 'focus_done' || prevId !== state.id)) {
            triggerPokeAnimation();
          }
        } else if (!isInitial && prevId && state.id && prevId !== state.id) {
          quoteIdx = -1;
          triggerPokeAnimation();
          showBubble(pickNextQuote(), { durationMs: 5500 });
        }
      }

      function showAiEnableHint() {
        var isEn = state && state.locale === 'en';
        showBubble(
          isEn
            ? 'Enable "AI Interactive Pet" in Settings to chat with me! (Click here to open Settings)'
            : '在设置里开启「AI 灵动桌宠」就能跟我聊天啦～（点击打开设置）',
          { durationMs: 7500, openSettingsOnClick: true }
        );
      }

      function handleChatClick() {
        if (state && state.aiEnabled) {
          setChatBoxOpen(!chatExpanded);
        } else {
          triggerPokeAnimation();
          showAiEnableHint();
        }
      }

      function handleAiPoke() {
        var now = Date.now();
        if (
          !state ||
          !state.aiEnabled ||
          chatInFlight ||
          now - lastAiPokeAt < 2500 ||
          !window.petBridge ||
          typeof window.petBridge.sendChat !== 'function'
        ) {
          showBubble(pickNextQuote(), { durationMs: 5500 });
          return;
        }
        lastAiPokeAt = now;
        chatInFlight = true;
        updateChatButtonState();
        updateSpark('thinking');
        showBubble('💭 ...', { durationMs: 12000 });
        window.petBridge
          .sendChat({
            trigger: 'poke',
            locale: state.locale || 'zh-CN',
            history: chatHistory.slice(-6),
          })
          .then(function (res) {
            if (res && typeof res.reply === 'string' && res.reply.trim()) {
              var replyText = res.reply.trim();
              updateSpark(res.mood || 'celebrate');
              triggerPokeAnimation();
              showBubble(replyText, { durationMs: 7500 });
              if (res.mode === 'ai') {
                pushHistory('assistant', replyText);
              }
            } else {
              updateSpark(state.mood || 'idle');
              showBubble(pickNextQuote(), { durationMs: 5500 });
            }
          })
          .catch(function () {
            updateSpark(state.mood || 'idle');
            showBubble(pickNextQuote(), { durationMs: 5500 });
          })
          .finally(function () {
            chatInFlight = false;
            updateChatButtonState();
          });
      }

      function submitPetChat(rawMsg) {
        var msg = typeof rawMsg === 'string' ? rawMsg.trim() : '';
        if (!msg || chatInFlight) return;
        if (!state || !state.aiEnabled) {
          showAiEnableHint();
          return;
        }
        if (!window.petBridge || typeof window.petBridge.sendChat !== 'function') return;

        var isEn = state.locale === 'en';
        var historySnapshot = chatHistory.slice(-10);
        chatInputEl.value = '';
        chatInFlight = true;
        updateChatButtonState();
        updateSpark('thinking');
        showBubble('💭 ...', { durationMs: 18000 });

        window.petBridge
          .sendChat({
            message: msg,
            trigger: 'chat',
            locale: state.locale || 'zh-CN',
            history: historySnapshot,
          })
          .then(function (res) {
            if (res && typeof res.reply === 'string' && res.reply.trim()) {
              var replyText = res.reply.trim();
              updateSpark(res.mood || 'celebrate');
              triggerPokeAnimation();
              showBubble(replyText, { durationMs: 14000 });
              if (res.mode === 'ai') {
                pushHistory('user', msg);
                pushHistory('assistant', replyText);
              }
            } else {
              updateSpark('encourage');
              showBubble(
                isEn ? 'Hmm, I could not reach the model just now. Check AI Pet settings!' : '刚刚没连上模型呢，去设置里检查下 AI 桌宠配置吧～',
                { durationMs: 7000 }
              );
            }
          })
          .catch(function () {
            updateSpark('encourage');
            showBubble(
              isEn ? 'Connection hiccup — try talking to me again in a moment!' : '网络开小差啦，稍后再跟我聊两句吧～',
              { durationMs: 6500 }
            );
          })
          .finally(function () {
            chatInFlight = false;
            updateChatButtonState();
            if (chatExpanded && chatInputEl) chatInputEl.focus();
          });
      }

      bubbleEl.addEventListener('click', function (e) {
        e.stopPropagation();
        if (bubbleOpensSettings && window.petBridge && typeof window.petBridge.openSettings === 'function') {
          hideBubble();
          window.petBridge.openSettings();
          return;
        }
        hideBubble();
      });

      btnChat.addEventListener('click', function (e) {
        e.stopPropagation();
        handleChatClick();
      });

      btnMain.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.focusMain();
      });

      btnSwap.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.switchNextMascot();
      });

      btnHide.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.petBridge) window.petBridge.closePet();
      });

      chatBarEl.addEventListener('submit', function (e) {
        e.preventDefault();
        e.stopPropagation();
        submitPetChat(chatInputEl.value);
      });

      chatBarEl.addEventListener('pointerdown', function (e) {
        e.stopPropagation();
      });

      chatInputEl.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setChatBoxOpen(false);
        }
      });

      chatCloseEl.addEventListener('click', function (e) {
        e.stopPropagation();
        setChatBoxOpen(false);
      });

      // Pointer drag (zero DPI drift via screenX/screenY delta + main.cjs setPosition) + poke click
      var activePointerId = null;
      var dragged = false;
      var startScreenX = 0;
      var startScreenY = 0;
      var startWinX = 0;
      var startWinY = 0;
      var latestTargetX = 0;
      var latestTargetY = 0;
      var rafScheduled = false;

      stageEl.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        pointerActive = true;
        activePointerId = e.pointerId;
        dragged = false;
        startScreenX = e.screenX;
        startScreenY = e.screenY;
        startWinX = window.screenX;
        startWinY = window.screenY;
        latestTargetX = startWinX;
        latestTargetY = startWinY;
        try {
          stageEl.setPointerCapture(e.pointerId);
        } catch (err) {}
        if (window.petBridge && typeof window.petBridge.getPosition === 'function') {
          window.petBridge.getPosition().then(function (pos) {
            if (!pointerActive || dragged) return;
            if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
              startWinX = pos.x;
              startWinY = pos.y;
              latestTargetX = pos.x;
              latestTargetY = pos.y;
            }
          }).catch(function () {});
        }
      });

      stageEl.addEventListener('pointermove', function (e) {
        if (!pointerActive || e.pointerId !== activePointerId) return;
        var dx = Math.round(e.screenX - startScreenX);
        var dy = Math.round(e.screenY - startScreenY);
        if (!dragged && Math.hypot(dx, dy) >= 4) {
          dragged = true;
          rootEl.classList.add('dragging');
        }
        if (dragged) {
          latestTargetX = startWinX + dx;
          latestTargetY = startWinY + dy;
          if (!rafScheduled) {
            rafScheduled = true;
            requestAnimationFrame(function () {
              rafScheduled = false;
              if (pointerActive && dragged && window.petBridge) {
                window.petBridge.setPosition(latestTargetX, latestTargetY);
              }
            });
          }
        }
      });

      function finishPointer(e, canceled) {
        if (!pointerActive || (activePointerId !== null && e.pointerId !== activePointerId)) return;
        var wasDragged = dragged;
        pointerActive = false;
        activePointerId = null;
        dragged = false;
        rootEl.classList.remove('dragging');
        try {
          stageEl.releasePointerCapture(e.pointerId);
        } catch (err) {}
        if (wasDragged) {
          if (window.petBridge && typeof window.petBridge.savePosition === 'function') {
            window.petBridge.savePosition(latestTargetX, latestTargetY);
          }
        } else if (!canceled) {
          triggerPokeAnimation();
          if (window.petBridge && typeof window.petBridge.notifyPoked === 'function') {
            window.petBridge.notifyPoked();
          }
          handleAiPoke();
        }
      }

      stageEl.addEventListener('pointerup', function (e) { finishPointer(e, false); });
      stageEl.addEventListener('pointercancel', function (e) { finishPointer(e, true); });

      stageEl.addEventListener('dblclick', function (e) {
        e.preventDefault();
        if (window.petBridge && typeof window.petBridge.focusMain === 'function') {
          window.petBridge.focusMain();
        }
      });

      document.addEventListener('contextmenu', function (e) {
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('#petChatInput')) {
          return;
        }
        e.preventDefault();
        if (window.petBridge && typeof window.petBridge.openContextMenu === 'function') {
          window.petBridge.openContextMenu();
        }
      });

      if (window.petBridge && typeof window.petBridge.onUpdate === 'function') {
        window.petBridge.onUpdate(function (nextState) {
          applyState(nextState, false);
        });
      }

      if (window.petBridge && typeof window.petBridge.onOpenChat === 'function') {
        window.petBridge.onOpenChat(function () {
          if (state && state.aiEnabled) {
            setChatBoxOpen(true);
          } else {
            showAiEnableHint();
          }
        });
      }

      if (window.petBridge && typeof window.petBridge.onPowerState === 'function') {
        window.petBridge.onPowerState(function (payload) {
          powerPaused = Boolean(payload && payload.paused);
          syncAnimationPause();
        });
      }

      applyState(state, true);
      syncAnimationPause();
      scheduleNextMicroMotion();
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  STICKY_ACCENTS,
  PET_WIN_WIDTH,
  PET_WIN_HEIGHT,
  PET_CHAT_WIDTH,
  PET_CHAT_HEIGHT,
  buildSplashHtml,
  buildStickyHtml,
  buildDesktopPetHtml,
};
