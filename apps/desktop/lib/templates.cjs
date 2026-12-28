'use strict';

const { escapeHtml, safeInlineJson } = require('./security.cjs');

const STICKY_ACCENTS = {
  cream: { bg: '#FDF0C4', header: '#F7E19C' },
  mint: { bg: '#D4F3E4', header: '#B9EBD3' },
  sky: { bg: '#D4ECFD', header: '#B8DFFA' },
  lilac: { bg: '#E8DDFD', header: '#D7C4FB' },
  coral: { bg: '#FCDFD8', header: '#F8C7BC' },
  paper: { bg: '#FFFDF8', header: '#F2EAD9' },
};

const PET_WIN_WIDTH = 240;
const PET_WIN_HEIGHT = 240;

function buildSplashHtml(subtitle, errorMessage) {
  const safeSubtitle = escapeHtml(subtitle || '正在启动本地知识引擎...');
  const safeError = errorMessage ? escapeHtml(errorMessage) : '';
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
    background-color: #FAF6EC;
    background-image: radial-gradient(#CFC7B6 1px, transparent 1px);
    background-size: 16px 16px;
    color: #1E1D1B;
    font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  }
  .card {
    width: min(460px, 88vw);
    background: #FFFDF8;
    border: 2.5px solid #1E1D1B;
    border-radius: 16px;
    box-shadow: 5px 5px 0 #1E1D1B;
    padding: 26px 28px;
  }
  .pill {
    display: inline-block;
    padding: 4px 10px;
    border: 2px solid #1E1D1B;
    border-radius: 999px;
    background: #FDF0C4;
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
    color: #5A564E;
    line-height: 1.55;
  }
  .err {
    margin-top: 14px;
    padding: 10px 12px;
    background: #FCDFD8;
    border: 2px solid #1E1D1B;
    border-radius: 10px;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
    color: #1E1D1B;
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
 * - Strict CSP
 * - Click-through transparent corners via `petBridge.setIgnoreMouseEvents`
 * - Automatic idle & powerMonitor animation pause (`petFloat`) to avoid continuous 60Hz GPU wakeups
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
    width: ${PET_WIN_WIDTH}px;
    height: ${PET_WIN_HEIGHT}px;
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
    min-height: 64px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 6px;
    pointer-events: none;
  }
  .speech-bubble {
    position: relative;
    max-width: 214px;
    padding: 6px 10px;
    border-radius: 12px;
    border: 2px solid #1E1D1B;
    background: #FFFDF7;
    box-shadow: 3px 3px 0 #1E1D1B;
    font-size: 12px;
    line-height: 1.36;
    font-weight: 600;
    color: #1E1D1B;
    text-align: center;
    cursor: pointer;
    pointer-events: auto;
    opacity: 0;
    transform: translateY(6px) scale(0.92);
    transition: opacity 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    visibility: hidden;
    word-break: break-word;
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
  }
  .bubble-text {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .pet-interactive {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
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
    0%, 100% { transform: translateY(0px); }
    50% { transform: translateY(-4px); }
  }
  @keyframes petPoke {
    0% { transform: scale(1, 1) translateY(0px); }
    22% { transform: scale(1.12, 0.88) translateY(4px); }
    52% { transform: scale(0.93, 1.09) translateY(-10px); }
    78% { transform: scale(1.04, 0.96) translateY(1px); }
    100% { transform: scale(1, 1) translateY(0px); }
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
    gap: 5px;
    opacity: 0;
    pointer-events: none;
    transform: translateY(4px);
    transition: opacity 150ms ease, transform 150ms ease;
  }
  .pet-interactive:hover .hover-bar {
    opacity: 1;
    pointer-events: auto;
    transform: translateY(0);
  }
  .pet-interactive:hover .timer-pill.active {
    opacity: 0;
    pointer-events: none;
  }
  .pet-root.dragging .hover-bar {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .pill-btn {
    height: 22px;
    padding: 0 8px;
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
  .pill-btn:active {
    transform: translate(1px, 1px);
    box-shadow: none;
  }
  .pill-btn.hidden {
    display: none;
  }
</style>
</head>
<body>
  <div id="petRoot" class="pet-root">
    <div class="bubble-slot">
      <div id="speechBubble" class="speech-bubble" role="status" aria-live="polite">
        <span id="bubbleText" class="bubble-text"></span>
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
          <button id="btnMain" class="pill-btn" type="button"></button>
          <button id="btnSwap" class="pill-btn" type="button"></button>
          <button id="btnHide" class="pill-btn" type="button"></button>
        </div>
      </div>
    </div>
  </div>
  <script>
    (function () {
      var state = ${initialJson};
      var rootEl = document.getElementById('petRoot');
      var bubbleEl = document.getElementById('speechBubble');
      var bubbleTextEl = document.getElementById('bubbleText');
      var interactiveEl = document.getElementById('petInteractive');
      var stageEl = document.getElementById('petStage');
      var avatarEl = document.getElementById('petAvatar');
      var fallbackEl = document.getElementById('petFallbackSvg');
      var sparkEl = document.getElementById('moodSpark');
      var timerPillEl = document.getElementById('timerPill');
      var btnMain = document.getElementById('btnMain');
      var btnSwap = document.getElementById('btnSwap');
      var btnHide = document.getElementById('btnHide');

      var bubbleTimer = null;
      var pokeTimer = null;
      var idleAnimTimer = null;
      var powerPaused = false;
      var idlePaused = false;
      var quoteIdx = -1;
      var lastBubbleShown = '';
      var currentlyIgnoringMouse = null;

      function syncAnimationPause() {
        if (powerPaused || idlePaused) {
          rootEl.classList.add('anim-paused');
        } else {
          rootEl.classList.remove('anim-paused');
        }
      }

      function bumpActivity() {
        idlePaused = false;
        syncAnimationPause();
        if (idleAnimTimer) clearTimeout(idleAnimTimer);
        idleAnimTimer = setTimeout(function () {
          idlePaused = true;
          syncAnimationPause();
        }, 18000);
      }

      function setClickThrough(ignore) {
        var next = Boolean(ignore);
        if (currentlyIgnoringMouse === next) return;
        currentlyIgnoringMouse = next;
        if (window.petBridge && typeof window.petBridge.setIgnoreMouseEvents === 'function') {
          window.petBridge.setIgnoreMouseEvents(next);
        }
      }

      function showBubble(text) {
        var clean = typeof text === 'string' ? text.trim() : '';
        if (!clean) return;
        bubbleTextEl.textContent = clean;
        bubbleEl.classList.add('visible');
        lastBubbleShown = clean;
        bumpActivity();
        if (bubbleTimer) clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(function () {
          bubbleEl.classList.remove('visible');
        }, 5500);
      }

      function hideBubble() {
        if (bubbleTimer) {
          clearTimeout(bubbleTimer);
          bubbleTimer = null;
        }
        bubbleEl.classList.remove('visible');
      }

      function triggerPokeAnimation() {
        bumpActivity();
        stageEl.classList.remove('poked');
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

        btnMain.textContent = isEn ? 'Main' : '主窗';
        btnSwap.textContent = isEn ? 'Swap' : '换只';
        btnHide.textContent = isEn ? 'Hide' : '收起';
        var canSwap = Array.isArray(state.availableMascots) && state.availableMascots.length > 1;
        btnSwap.classList.toggle('hidden', !canSwap);

        if (state.focusTimerText) {
          timerPillEl.textContent = '⏱ ' + state.focusTimerText;
          timerPillEl.classList.add('active');
        } else {
          timerPillEl.textContent = '';
          timerPillEl.classList.remove('active');
        }

        updateSpark(state.mood);

        if (state.bubbleText && (isInitial || state.bubbleText !== lastBubbleShown || prevId !== state.id || prevMood !== state.mood)) {
          showBubble(state.bubbleText);
          if (!isInitial && (state.mood === 'celebrate' || state.mood === 'focus_done' || prevId !== state.id)) {
            triggerPokeAnimation();
          }
        } else if (!isInitial && prevId && state.id && prevId !== state.id) {
          quoteIdx = -1;
          triggerPokeAnimation();
          showBubble(pickNextQuote());
        } else if (state.mood && state.mood !== 'idle') {
          bumpActivity();
        }
      }

      bubbleEl.addEventListener('click', function (e) {
        e.stopPropagation();
        hideBubble();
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

      // Pointer drag (zero DPI drift via screenX/screenY delta + main.cjs setPosition) + poke click
      var pointerActive = false;
      var activePointerId = null;
      var dragged = false;
      var startScreenX = 0;
      var startScreenY = 0;
      var startWinX = 0;
      var startWinY = 0;
      var latestTargetX = 0;
      var latestTargetY = 0;
      var rafScheduled = false;

      // Click-through toggle: only capture mouse when over pet interactive area or visible speech bubble
      function isPointOverInteractive(target) {
        if (!target || typeof target.closest !== 'function') return false;
        if (target.closest('#petInteractive')) return true;
        var bub = target.closest('#speechBubble');
        if (bub && bub.classList.contains('visible')) return true;
        return false;
      }

      document.addEventListener('mousemove', function (e) {
        if (pointerActive) {
          setClickThrough(false);
          return;
        }
        var hit = isPointOverInteractive(e.target);
        setClickThrough(!hit);
        if (hit) bumpActivity();
      });

      document.addEventListener('mouseleave', function () {
        if (!pointerActive) {
          setClickThrough(true);
        }
      });

      if (interactiveEl) {
        interactiveEl.addEventListener('mouseenter', function () {
          setClickThrough(false);
          bumpActivity();
        });
      }

      stageEl.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        setClickThrough(false);
        bumpActivity();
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
          showBubble(pickNextQuote());
          if (window.petBridge && typeof window.petBridge.notifyPoked === 'function') {
            window.petBridge.notifyPoked();
          }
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
        if (!isPointOverInteractive(e.target)) return;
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

      if (window.petBridge && typeof window.petBridge.onPowerState === 'function') {
        window.petBridge.onPowerState(function (payload) {
          powerPaused = Boolean(payload && payload.paused);
          syncAnimationPause();
        });
      }

      applyState(state, true);
      bumpActivity();
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  STICKY_ACCENTS,
  PET_WIN_WIDTH,
  PET_WIN_HEIGHT,
  buildSplashHtml,
  buildStickyHtml,
  buildDesktopPetHtml,
};
