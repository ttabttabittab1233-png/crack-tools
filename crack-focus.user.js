// ==UserScript==
// @name         크랙 채팅 몰입 모드
// @namespace    local.crack.focus
// @version      1.1.0
// @description  PC 에피소드 화면에서 상단 메뉴와 왼쪽 사이드바를 함께 접거나 펼칩니다.
// @match        https://crack.wrtn.ai/*
// @run-at       document-end
// @noframes
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        window.onurlchange
// ==/UserScript==

(() => {
  'use strict';

  const episodePath = /^\/stories\/[^/]+\/episodes\/[^/]+\/?$/;
  const desktop = window.matchMedia('(min-width: 768px)');
  const foldedAttribute = 'data-crack-focus-folded';
  const preferenceKey = 'fold-navigation';
  const button = document.createElement('button');
  button.id = 'crack-focus-toggle';
  button.type = 'button';
  button.textContent = '☰';
  button.hidden = true;
  let folded = GM_getValue(preferenceKey, true);
  let hideTimer;
  let pointerStart;

  // Target the two navigation containers in the episode shell. The main element
  // is their sibling, so the site's flex layout reclaims both dimensions.
  const row = `html[${foldedAttribute}] #__next .relative.flex.h-full.min-h-0`;
  GM_addStyle(`
    @media (min-width: 768px) {
      ${row} > .bg-sidebar.shrink-0,
      ${row} > .flex-1.flex-col > .shrink-0:has(a[href="/characters"]):has(a[href="/my"]) {
        display: none !important;
      }
    }
    #crack-focus-toggle {
      position: fixed;
      bottom: 12px;
      left: 8px;
      z-index: 30;
      margin: 0;
      width: 32px;
      height: 32px;
      padding: 0;
      border: 1px solid #59595d;
      border-radius: 20px;
      background: #222225;
      color: #d9d9dc;
      font: 500 17px/1 system-ui, sans-serif;
      cursor: pointer;
    }
    #crack-focus-toggle[hidden] { display: none !important; }
    #crack-focus-toggle:hover, #crack-focus-toggle:focus-visible {
      background: #38383d;
      color: white;
    }
    #crack-focus-toggle:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }
  `);

  function updateView() {
    const active = desktop.matches && episodePath.test(location.pathname);
    document.documentElement.toggleAttribute(foldedAttribute, active && folded);
    if (!active) {
      hideIcon();
      button.remove();
      return;
    }
    button.title = `상단 메뉴와 왼쪽 사이드바 ${folded ? '펼치기' : '접기'}`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', String(!folded));
    if (!button.isConnected) document.body.append(button);
  }

  function hideIcon() {
    clearTimeout(hideTimer);
    button.hidden = true;
  }

  function toggleMenus() {
    if (!button.isConnected) return;
    folded = !folded;
    GM_setValue(preferenceKey, folded);
    hideIcon();
    updateView();
  }

  // A caret hit test distinguishes a printed character from the empty part
  // of the same line, including a line fragmented between book columns.
  function hitsText(x, y) {
    const range = document.caretRangeFromPoint(x, y);
    if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return false;
    const node = range.startContainer;
    const offset = range.startOffset;
    range.setStart(node, Math.max(0, offset - 1));
    range.setEnd(node, Math.min(node.length, offset + 1));
    return Array.from(range.getClientRects()).some(rect =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
  }

  document.addEventListener('pointerdown', event => {
    pointerStart = [event.clientX, event.clientY];
  }, true);
  document.addEventListener('click', event => {
    const el = event.target;
    if (!button.isConnected || !(el instanceof Element) || el.closest('#crack-focus-toggle')) return;
    hideIcon();
    if (!event.detail || event.button !== 0 || !pointerStart ||
        Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 5 ||
        !el.closest('main') || document.getSelection()?.isCollapsed === false ||
        el.closest('a, button, input, textarea, select, [contenteditable], label, [role="button"], [role="dialog"], [role="menu"], [role="listbox"], img, picture, video, canvas, svg, pre, .cursor-pointer, [data-crack-book-editor]') ||
        hitsText(event.clientX, event.clientY)) return;
    button.hidden = false;
    hideTimer = setTimeout(hideIcon, 3000);
  }, true);
  button.addEventListener('click', toggleMenus);
  GM_registerMenuCommand('채팅 상단 메뉴와 왼쪽 사이드바 접기 / 펼치기', toggleMenus);

  // The site can switch episodes without a full page load.
  window.addEventListener('urlchange', updateView);
  window.navigation?.addEventListener('currententrychange', updateView);
  window.addEventListener('pageshow', updateView);
  desktop.addEventListener('change', updateView);
  updateView();
})();
