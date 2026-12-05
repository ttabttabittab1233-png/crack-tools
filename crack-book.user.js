// ==UserScript==
// @name         Bookrack
// @namespace    local.crack.book
// @version      1.4.1
// @description  PC 채팅방에서 대화를 두 쪽씩 읽고 마지막 문단 아래에 답장을 씁니다.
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

  const desktop = matchMedia('(min-width: 768px) and (min-height: 360px)');
  const episode = /^\/stories\/[^/]+\/episodes\/[^/]+\/?$/;
  const groupSelector = '[data-message-group-id]';
  const olderMarker = groupSelector + ' > .items-center[class~="py-[35px]"]';
  const olderSpinner = groupSelector + ' > .flex-col.items-center.py-5';
  // Crack marks the user's message differently in its prose and bubble layouts.
  const userMessageSelector = ':scope > .flex-col > .flex-row.border-y.border-outline_tertiary, ' +
    ':scope > .flex-col.items-end .break-all.bg-surface_chat_secondary';
  const editorSelector = '.__chat_input_textarea';
  const noteSources = '.wrtn-codeblock, pre, img';
  const noPaging = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="tablist"], video';
  const popupSelector = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
  // The episode toolbar is the chat row's sibling. Guest chats use a single fading bar.
  const episodeToolbar = ':is([class~="group/header"], .absolute.h-12.transition-opacity):has(+ .flex-row [data-crack-book-shell])';
  const ownedShadows = new WeakSet();
  let enabled = GM_getValue('enabled', true);
  let foldCode = GM_getValue('fold-code', true);
  let showFolio = GM_getValue('show-folio', true);
  let settingsDialog;
  let book = null;
  let frame = 0;
  let slotId = 0;

  GM_addStyle(`
    [data-crack-book-shell] {
      --book-top: 46px;
      --book-bottom: 38px;
      --book-side: clamp(40px, 4.6%, 104px);
      --book-gap: clamp(36px, 5vw, 100px);
      isolation: isolate;
    }
    html[data-crack-focus-folded] [data-crack-book-shell] { --book-top: 8px; }
    ${episodeToolbar} {
      position: relative !important; flex: none;
    }
    ${episodeToolbar}[class~="group/header"] { display: flow-root; }
    ${episodeToolbar} + .flex-row { min-height: 0; }
    ${episodeToolbar} + .flex-row [data-crack-book-shell] { --book-top: 8px; }
    /* The site hides a 3rem row using translate or opacity. Clip its empty
       hit area too, leaving a small hover target above the book's top inset.
       Any status rows below the toolbar keep their own space. */
    ${episodeToolbar}:is(.opacity-0, :has(> .-translate-y-12)):not(:hover, :focus-within) {
      margin-bottom: -3rem;
      clip-path: inset(0 0 calc(3rem - 4px) 0);
    }
    [data-crack-book-no-folio] { --book-bottom: 8px; }
    [data-crack-book-shell]::before {
      content: ""; position: absolute; pointer-events: none;
      inset: min(32px, var(--book-top)) auto min(34px, var(--book-bottom)) 50%; width: 1px;
      background: currentColor; opacity: .12;
    }
    [data-crack-book-view] {
      position: absolute !important;
      inset: var(--book-top) var(--book-side) var(--book-bottom) !important;
      width: auto !important; height: auto !important;
      overflow: hidden !important; scrollbar-width: none;
      overflow-anchor: none; overscroll-behavior: contain; scroll-behavior: auto !important;
    }
    [data-crack-book-flow] {
      position: relative !important; display: block !important;
      box-sizing: border-box !important; width: 100% !important;
      height: 100% !important; min-height: 0 !important;
      margin: 0 !important; padding: 0 !important;
      column-count: 2; column-fill: auto; column-gap: var(--book-gap);
    }
    /* Extend the last odd spread through the empty facing page. */
    [data-crack-book-flow]::after {
      content: ""; position: absolute; top: 0; width: 1px; height: 1px;
      left: calc(100% + var(--book-end, 0px) - 1px); pointer-events: none;
    }
    [data-crack-book-path], [data-crack-book-list] { display: contents !important; }
    [data-crack-book-list] > ${olderMarker} { display: none !important; }
    [data-crack-book-list] > ${olderMarker}[data-crack-book-request] {
      display: block !important; position: absolute !important;
      top: 6px; left: var(--book-history-x, 8px);
      width: 1px !important; height: 1px !important; padding: 0 !important;
      pointer-events: none;
    }
    [data-crack-book-view][data-crack-book-scroll-room]::after {
      content: ""; position: absolute; left: 0; top: calc(100% + 2px);
      width: 1px; height: 1px; pointer-events: none;
    }
    [data-crack-book-flow] > .min-h-\\[150px\\],
    [data-crack-book-flow] > .absolute.pointer-events-none:not([data-crack-book-editor]) {
      display: none !important;
    }
    [data-crack-book-list] > * { margin-block-end: 1em; max-width: 100%; }
    [data-crack-book-list] :is(.flex-col, .flex-row):has(:is(p, pre, blockquote, .break-all)) {
      display: block !important;
    }
    [data-crack-book-list] :is(p, blockquote, pre, li) {
      overflow-wrap: anywhere; orphans: 2; widows: 2;
    }
    [data-crack-book-list] pre { white-space: pre-wrap; overflow: visible; }
    [data-crack-book-list] .wrtn-codeblock > :first-child { break-after: avoid-column; }
    [data-crack-book-list] .overflow-hidden:has(pre) { overflow: visible; }
    [data-crack-book-keep="lines"] {
      padding-bottom: var(--book-reserve) !important;
      margin-bottom: calc(0px - var(--book-reserve)) !important;
    }
    [data-crack-book-keep="block"] { break-before: column; }
    [data-crack-book-list] img {
      max-width: 100% !important; max-height: 48vh !important;
      object-fit: contain !important; break-inside: avoid;
    }
    [data-crack-book-list] [data-crack-book-stowed] { display: none !important; }
    [data-crack-book-list] .crack-book-note {
      display: inline-flex; align-items: center; gap: .65em;
      max-width: 100%; margin: .3em 0; padding: .4em .8em;
      border: 1px solid #8885; border-radius: 5px; color: inherit;
      background: #8881; text-align: start; font: 500 .9em/1.5 system-ui, sans-serif;
      cursor: pointer; break-inside: avoid-column; vertical-align: top;
    }
    .crack-book-note:hover, .crack-book-note:focus-visible { background: #8883; }
    .crack-book-note > span::before {
      content: ""; display: inline-block; width: .65em; height: .95em;
      margin-inline-end: .55em; background: currentColor; opacity: .7;
      clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 73%, 0 100%);
    }
    [data-crack-book-list] .crack-book-note-strip {
      display: inline-flex; flex-direction: column; align-items: stretch;
      width: 100%; padding: 0; overflow: hidden; gap: 0;
    }
    .crack-book-note-strip > span { padding: .4em .8em; }
    [data-crack-book-list] .crack-book-note-strip > img {
      display: block; width: 100% !important; height: clamp(72px, 15vh, 145px) !important;
      object-fit: cover !important; object-position: center top; border: 0;
    }
    dialog.crack-book-reader {
      position: fixed; inset: 0; margin: auto; box-sizing: border-box;
      width: min(90vw, 860px); height: fit-content; max-height: 90dvh;
      padding: 0; border: 1px solid #8886; border-radius: 12px;
      background: var(--bg_screen, #222225); color: var(--text_primary, #f2f2f3);
      overflow: hidden; box-shadow: 0 12px 48px #0005;
    }
    dialog.crack-book-reader[open] { display: flex; flex-direction: column; }
    dialog.crack-book-settings { width: min(90vw, 360px); }
    .crack-book-settings label {
      display: flex; align-items: center; gap: .7em; padding: 10px 16px; cursor: pointer;
    }
    .crack-book-settings label:last-child { margin-bottom: 6px; }
    .crack-book-shortcuts {
      display: grid; grid-template-columns: auto 1fr; gap: 5px 16px;
      margin: 4px 16px 14px; padding-top: 10px; border-top: 1px solid #8884;
      font: 13px/1.5 system-ui, sans-serif;
    }
    .crack-book-shortcuts dt { font-weight: 600; }
    .crack-book-shortcuts dd { margin: 0; }
    [data-crack-book-turn-target] {
      outline: 2px solid currentColor; outline-offset: -2px;
    }
    .crack-book-hover {
      position: fixed; z-index: 2147483646; box-sizing: border-box;
      width: max-content; max-width: min(34rem, calc(100vw - 16px));
      max-height: min(42vh, 22rem); overflow: auto; overscroll-behavior: contain;
      border: 1px solid #8887; border-radius: 8px; box-shadow: 0 4px 20px #0005;
      background: var(--bg_screen, #222225); color: var(--text_primary, #f2f2f3);
    }
    .crack-book-reader::backdrop { background: #0009; }
    .crack-book-reader > header {
      flex: none; display: flex; align-items: center; gap: 12px;
      padding: 8px 14px; border-bottom: 1px solid #8884; font: 500 14px/1.5 system-ui, sans-serif;
    }
    .crack-book-reader > header strong { flex: 1; overflow-wrap: anywhere; }
    .crack-book-reader button { padding: 4px 8px; border-radius: 4px; color: inherit; cursor: pointer; }
    .crack-book-reader button:hover, .crack-book-reader button:focus-visible { background: #8883; }
    .crack-book-reader-body { min-height: 0; overflow: auto; overscroll-behavior: contain; }
    .crack-book-reader-body pre, .crack-book-hover pre {
      margin: 0; padding: 16px; white-space: pre-wrap; overflow-wrap: anywhere;
      line-height: 1.55; user-select: text;
    }
    .crack-book-reader-body > img {
      display: block; width: 100%; height: auto; max-height: none; max-width: none;
    }
    [data-crack-book-editor] {
      position: static !important; display: block !important;
      width: 100% !important; max-width: none !important;
      overflow: visible !important; break-inside: avoid-column;
      pointer-events: auto !important; margin-block: .5em 0;
    }
    [data-crack-book-editor] > div,
    [data-crack-book-editor] > div > div {
      width: 100% !important; max-width: 100% !important;
      min-width: 0 !important; padding: 0 !important;
    }
    [data-crack-book-editor] .justify-end:empty { display: none; }
    .crack-book-turn {
      position: absolute; top: 50%; transform: translateY(-50%); z-index: 4;
      width: 32px; height: 48px; padding: 0; border: 0; border-radius: 8px;
      background: transparent; color: inherit; opacity: .55;
      font: 28px/1 system-ui, sans-serif; cursor: pointer;
      overflow: visible !important;
    }
    .crack-book-turn[data-dir="-1"] { left: 2px; }
    .crack-book-turn[data-dir="1"] { right: 2px; }
    .crack-book-turn:hover, .crack-book-turn:focus-visible { opacity: 1; background: #8882; }
    .crack-book-turn:disabled { opacity: .14; cursor: default; pointer-events: auto; }
    .crack-book-folio {
      position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%);
      font: 12px/1.4 system-ui, sans-serif; font-variant-numeric: tabular-nums;
      opacity: .56; pointer-events: none; overflow: visible !important;
    }
    .crack-book-folio[hidden] { display: none !important; }
  `);

  function queueLayout() {
    if (!frame) frame = requestAnimationFrame(refresh);
  }

  function findParts() {
    for (const editor of document.querySelectorAll('main .stick-to-bottom ' + editorSelector)) {
      const shell = editor.closest('.stick-to-bottom');
      const view = shell.firstElementChild;
      const flow = view?.firstElementChild;
      const dock = editor.closest('.absolute.bottom-0');
      const list = flow?.querySelector(groupSelector)?.parentElement;
      if (list?.classList.contains('flex-col-reverse') && dock?.parentElement === flow &&
          (!list.shadowRoot || ownedShadows.has(list.shadowRoot))) {
        return { shell, view, flow, list, dock };
      }
    }
    return null;
  }

  // Named slots change only the visual order. React still owns the same light
  // DOM nodes, message controls, IME editor and send button in their usual order.
  function projectMessages(b) {
    const children = Array.from(b.list.children).reverse();
    if (children.length === b.items.length && children.every((node, i) => node === b.items[i])) return;
    const current = new Set(children);
    for (const [node, slot] of b.slots) {
      if (current.has(node)) continue;
      slot.remove();
      node.removeAttribute('slot');
      b.slots.delete(node);
    }
    children.forEach((node, i) => {
      let slot = b.slots.get(node);
      if (!slot) {
        slot = document.createElement('slot');
        slot.name = 'crack-page-' + ++slotId;
        node.slot = slot.name;
        b.slots.set(node, slot);
      }
      if (b.shadow.children[i] !== slot) b.shadow.insertBefore(slot, b.shadow.children[i] || null);
    });
    b.items = children;
  }

  function makeArrow(direction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'crack-book-turn';
    button.dataset.dir = direction;
    button.textContent = direction < 0 ? '‹' : '›';
    button.title = direction < 0 ? '이전 두 쪽 (←)' : '다음 두 쪽 (→)';
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', event => {
      // The episode wrapper toggles its header on any bubbled click.
      event.stopPropagation();
      goToSpread(book.index + direction);
    });
    return button;
  }

  // Preserve the highlighter's text and colors in the reader without copying
  // IDs, controls, event handlers or embedded content from a message.
  function copyCodeText(from, into) {
    for (const child of from.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        into.append(child.cloneNode());
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches('br')) {
          into.append('\n');
          continue;
        }
        const color = child.style?.getPropertyValue('--shiki-dark') || child.style?.color;
        if (child.matches('span') && color) {
          const span = document.createElement('span');
          span.style.color = color;
          copyCodeText(child, span);
          into.append(span);
        } else {
          copyCodeText(child, into);
        }
      }
    }
  }

  function observeCode(source, pre) {
    const render = () => {
      const code = source.matches('pre') ? source : source.querySelector('pre');
      if (!code) return;
      pre.style.fontFamily = getComputedStyle(code).fontFamily;
      const fragment = document.createDocumentFragment();
      copyCodeText(code, fragment);
      pre.replaceChildren(fragment);
    };
    render();
    const watch = new MutationObserver(render);
    watch.observe(source, { childList: true, characterData: true, subtree: true });
    return watch;
  }

  function dismissPreview(b) {
    clearTimeout(b.previewTimer);
    if (!b.hover) return;
    b.hover.watch.disconnect();
    b.hover.button.removeAttribute('aria-describedby');
    b.hover.box.remove();
    b.hover = null;
  }

  function delayDismiss(b) {
    clearTimeout(b.previewTimer);
    b.previewTimer = setTimeout(() => dismissPreview(b), 200);
  }

  function previewCode(b, source, button) {
    clearTimeout(b.previewTimer);
    if (b.hover?.button === button) return;
    dismissPreview(b);
    b.previewTimer = setTimeout(() => {
      if (book !== b || !foldCode || !button.isConnected || b.reader || settingsDialog?.open) return;
      const box = document.createElement('div');
      box.className = 'crack-book-hover';
      box.id = 'crack-book-code-preview';
      box.setAttribute('role', 'tooltip');
      const pre = document.createElement('pre');
      const watch = observeCode(source, pre);
      box.append(pre);
      document.body.append(box);
      const r = button.getBoundingClientRect();
      const below = innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const useBelow = box.offsetHeight <= below || below >= above;
      box.style.maxHeight = Math.min(box.offsetHeight, Math.max(32, useBelow ? below : above)) + 'px';
      box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
      box.style.top = (useBelow ? r.bottom + 4 : Math.max(8, r.top - box.offsetHeight - 4)) + 'px';
      button.setAttribute('aria-describedby', box.id);
      box.addEventListener('pointerenter', () => clearTimeout(b.previewTimer));
      box.addEventListener('pointerleave', () => delayDismiss(b));
      b.hover = { box, button, watch };
    }, 140);
  }

  function readNote(b, source, note) {
    if (b.reader?.dialog.open) return;
    dismissPreview(b);
    const isImage = source instanceof HTMLImageElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'crack-book-reader';
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = isImage ? '그림' : note.label.textContent;
    dialog.setAttribute('aria-label', title.textContent);
    const body = document.createElement('div');
    body.className = 'crack-book-reader-body';
    body.tabIndex = 0;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '닫기';
    close.addEventListener('click', () => dialog.close());
    header.append(title);
    let watch;
    if (isImage) {
      const full = document.createElement('img');
      full.alt = source.alt || '세로 그림';
      full.src = source.currentSrc || source.src;
      body.append(full);
    } else {
      const pre = document.createElement('pre');
      body.append(pre);
      watch = observeCode(source, pre);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = '복사';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(pre.textContent);
          copy.textContent = '복사됨';
        } catch {
          const range = document.createRange();
          range.selectNodeContents(pre);
          document.getSelection().removeAllRanges();
          document.getSelection().addRange(range);
          copy.textContent = 'Ctrl+C로 복사';
        }
      });
      header.append(copy);
    }
    header.append(close);
    dialog.append(header, body);
    document.body.append(dialog);
    b.reader = { source, dialog };
    dialog.addEventListener('close', () => {
      watch?.disconnect();
      dialog.remove();
      if (b.reader?.dialog === dialog) b.reader = null;
      if (book === b && !b.reader && note.button.isConnected) note.button.focus({ preventScroll: true });
    }, { once: true });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right ||
          event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    dialog.showModal();
    body.focus({ preventScroll: true });
  }

  function removeNote(b, source, note) {
    if (b.hover?.button === note.button) dismissPreview(b);
    if (b.readingMark?.element === note.button) b.readingMark = { element: source };
    if (b.reader?.source === source) b.reader.dialog.close();
    source.removeAttribute('data-crack-book-stowed');
    note.button.remove();
    b.notes.delete(source);
  }

  function syncNotes(b) {
    if (!b.scanNotes) return;
    b.scanNotes = false;
    const present = new Set();
    for (const source of b.list.querySelectorAll(noteSources)) {
      if (source.closest('.crack-book-note, button, [contenteditable="true"]')) continue;
      const isImage = source instanceof HTMLImageElement;
      if (isImage) {
        if (!source.naturalWidth || source.naturalHeight / source.naturalWidth < 2.5 ||
            source.closest('.wrtn-codeblock, pre')) continue;
      } else if (!foldCode || (source.matches('pre') && source.closest('.wrtn-codeblock'))) continue;
      present.add(source);
      let note = b.notes.get(source);
      if (!note) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'crack-book-note';
        button.setAttribute('aria-haspopup', 'dialog');
        const label = document.createElement('span');
        note = { button, label };
        if (isImage) {
          button.classList.add('crack-book-note-strip');
          note.preview = document.createElement('img');
          note.preview.alt = '';
          button.append(note.preview);
        } else {
          button.addEventListener('pointerenter', event => {
            if (event.pointerType !== 'touch') previewCode(b, source, button);
          });
          button.addEventListener('pointerleave', () => delayDismiss(b));
          button.addEventListener('focus', () => {
            if (button.matches(':focus-visible')) previewCode(b, source, button);
          });
          button.addEventListener('blur', () => delayDismiss(b));
        }
        button.append(label);
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          readNote(b, source, note);
        });
        b.notes.set(source, note);
      }
      const name = isImage ? '펼치기' :
        source.querySelector('[data-search-ignore]')?.textContent.trim() || '코드 블록';
      if (note.label.textContent !== name) {
        note.label.textContent = name;
        note.button.setAttribute('aria-label', isImage ? '그림 펼치기' : name + ' 책갈피 열기');
      }
      if (isImage && note.preview.src !== (source.currentSrc || source.src)) {
        note.preview.src = source.currentSrc || source.src;
      }
      if (source.previousElementSibling !== note.button) source.before(note.button);
      source.setAttribute('data-crack-book-stowed', '');
    }
    for (const [source, note] of b.notes) {
      if (!present.has(source)) removeNote(b, source, note);
    }
  }

  function openBook(parts) {
    const { shell, view, flow, list, dock } = parts;
    const originalScroll = view.scrollTop;
    const shadow = list.shadowRoot || list.attachShadow({ mode: 'open' });
    ownedShadows.add(shadow);
    shadow.replaceChildren();
    const paths = [];
    for (let node = list.parentElement; node && node !== flow; node = node.parentElement) {
      node.setAttribute('data-crack-book-path', '');
      paths.push(node);
    }
    for (const [key, node] of Object.entries({ shell, view, flow, list, editor: dock })) {
      node.setAttribute('data-crack-book-' + key, '');
    }
    const previous = makeArrow(-1);
    const next = makeArrow(1);
    const folio = document.createElement('span');
    folio.className = 'crack-book-folio';
    folio.setAttribute('aria-live', 'polite');
    shell.append(previous, next, folio);
    const resize = new ResizeObserver(queueLayout);
    resize.observe(view);
    resize.observe(dock);
    view.scrollTop = 0;
    const listeners = new AbortController();
    book = { ...parts, paths, shadow, originalScroll, previous, next, folio, resize, listeners,
      path: location.pathname, items: [], slots: new Map(), index: 0, last: 0,
      stride: 0, oldest: null, anchor: null, anchorOffset: 0, notes: new Map(), scanNotes: true };
    enableWheelPaging(book);
  }

  function closeBook() {
    if (!book) return;
    const b = book;
    book = null;
    b.listeners.abort();
    finishHistory(b);
    b.resize.disconnect();
    dismissPreview(b);
    b.turnTarget?.removeAttribute('data-crack-book-turn-target');
    b.shell.removeAttribute('data-crack-book-no-folio');
    for (const [source, note] of b.notes) removeNote(b, source, note);
    b.previous.remove(); b.next.remove(); b.folio.remove();
    for (const node of b.slots.keys()) node.removeAttribute('slot');
    // The default slot also projects messages React adds after book mode ends.
    b.shadow.replaceChildren(document.createElement('slot'));
    for (const node of b.paths) node.removeAttribute('data-crack-book-path');
    for (const [key, node] of Object.entries({ shell: b.shell, view: b.view,
      flow: b.flow, list: b.list, editor: b.dock })) node.removeAttribute('data-crack-book-' + key);
    b.flow.style.removeProperty('--book-end');
    b.flow.style.removeProperty('--book-reserve');
    b.ending?.removeAttribute('data-crack-book-keep');
    b.view.scrollLeft = 0;
    b.view.scrollTop = b.originalScroll;
  }

  function pageOf(b, x) {
    return Math.max(0, Math.floor((x - b.view.getBoundingClientRect().left + b.view.scrollLeft + 1) / (b.stride / 2)));
  }

  // One character has an unambiguous column even when its paragraph or
  // message occupies several spreads. Keep that character across reflows.
  function markRect(b, mark) {
    if (!mark || !b.flow.contains(mark.element)) return null;
    const stowed = mark.element.closest('[data-crack-book-stowed]');
    if (stowed) return b.notes.get(stowed)?.button.getClientRects()[0];
    if (mark.node?.isConnected && mark.offset < mark.node.length) {
      const range = document.createRange();
      range.setStart(mark.node, mark.offset);
      range.setEnd(mark.node, mark.offset + 1);
      return range.getClientRects()[0];
    }
    return mark.element.getClientRects()[0];
  }

  function markAt(b, x, y) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !b.flow.contains(hit)) return null;
    if (b.dock.contains(hit)) return { element: b.dock };
    if (!b.list.contains(hit)) return null;
    const media = hit.closest('.crack-book-note') || hit.closest('img, video');
    if (media) return { element: media };
    const caret = document.caretRangeFromPoint(x, y);
    const node = caret?.startContainer;
    if (node?.nodeType !== Node.TEXT_NODE || !node.length || !b.list.contains(node)) return null;
    const mark = { node, offset: Math.min(caret.startOffset, node.length - 1), element: node.parentElement };
    const r = markRect(b, mark);
    return r && y >= r.top - 3 && y <= r.bottom + 3 && x >= r.left - 12 && x <= r.right + 12 ? mark : null;
  }

  function firstVisibleMark(b) {
    const view = b.view.getBoundingClientRect();
    const width = view.width - b.stride / 2;
    for (const side of [0, 1]) {
      const left = view.left + side * b.stride / 2;
      for (let y = view.top + 8; y < view.bottom; y += 18) {
        for (const offset of [18, width * .3, width * .65]) {
          const mark = markAt(b, left + offset, y);
          if (mark) return mark;
        }
      }
    }
    return null;
  }

  // If the editor would be alone at the top of the next page, reserve its
  // height at the end of the final paragraph. The negative margin lets the
  // real editor occupy that space after Chromium moves the final lines.
  function keepEndingTogether(b) {
    let ending;
    for (let i = b.items.length - 1; i >= 0 && !ending; i--) {
      ending = Array.from(b.items[i].querySelectorAll('p, li, pre, blockquote, img, .crack-book-note')).reverse()
        .find(el => (el.matches('.crack-book-note') || !el.closest('button, [role="button"], [contenteditable], .sr-only')) &&
          el.getClientRects().length);
    }
    const dimensions = b.view.clientWidth + 'x' + b.view.clientHeight;
    if (b.ending !== ending || b.endingSize !== dimensions) {
      b.ending?.removeAttribute('data-crack-book-keep');
      b.ending = ending;
      b.endingSize = dimensions;
    }
    if (!ending) return;
    const reserve = Math.min(b.view.clientHeight * .7, b.dock.offsetHeight + 64);
    b.flow.style.setProperty('--book-reserve', Math.ceil(reserve) + 'px');
    if (ending.hasAttribute('data-crack-book-keep')) return;
    const lastRect = Array.from(ending.getClientRects()).at(-1);
    if (pageOf(b, lastRect.left) >= pageOf(b, b.dock.getBoundingClientRect().left)) return;
    if (ending.matches('p, li, blockquote') && !ending.querySelector('img')) {
      ending.setAttribute('data-crack-book-keep', 'lines');
    } else if (lastRect.height + reserve < b.view.clientHeight) {
      ending.setAttribute('data-crack-book-keep', 'block');
    }
  }

  function finishHistory(b) {
    const load = b.historyLoad;
    if (!load) return;
    cancelAnimationFrame(load.frame);
    clearTimeout(load.timer);
    load.marker?.removeAttribute('data-crack-book-request');
    b.view.removeAttribute('data-crack-book-scroll-room');
    b.flow.style.removeProperty('--book-history-x');
    b.historyLoad = null;
  }

  // Crack's upper-edge observer requires an actual decreasing scrollTop
  // before the marker enters the viewport. Give the horizontal reader two
  // pixels of vertical travel, then expose the site's own marker for its debounce.
  function showOlderMarker(b, load, marker) {
    load.marker?.removeAttribute('data-crack-book-request');
    load.marker = marker;
    b.view.setAttribute('data-crack-book-scroll-room', '');
    b.view.scrollTop = 2;
    load.frame = requestAnimationFrame(() => {
      b.view.scrollTop = 0;
      load.frame = requestAnimationFrame(() => {
        b.flow.style.setProperty('--book-history-x', (b.view.scrollLeft + 8) + 'px');
        marker.setAttribute('data-crack-book-request', '');
      });
    });
  }

  function requestOlder(b, after = 0) {
    if (b.historyLoad) {
      if (after) b.historyLoad.after = after;
      return;
    }
    const marker = b.list.querySelector(olderMarker);
    if (!marker && !b.list.querySelector(olderSpinner)) return;
    const load = b.historyLoad = { marker: null, after, retried: false };
    if (marker) showOlderMarker(b, load, marker);
    queueLayout();
    // An intersection can be ignored while Crack is revalidating. Retry
    // once if idle; leave a slow in-flight request alone until React settles.
    function check() {
      if (b.historyLoad !== load) return;
      const next = b.list.querySelector(olderMarker);
      if (b.list.querySelector(olderSpinner)) {
        load.timer = setTimeout(check, 1500);
      } else if (!load.retried && next) {
        load.retried = true;
        showOlderMarker(b, load, next);
        load.timer = setTimeout(check, 1500);
      } else {
        finishHistory(b);
        queueLayout();
      }
    }
    load.timer = setTimeout(check, 1500);
  }

  function displaySpread(b) {
    b.index = Math.max(0, Math.min(b.last, b.index));
    b.view.scrollLeft = Math.round(b.index * b.stride);
    const first = b.index * 2 + 1;
    const label = first < b.pages ? `${first}–${first + 1} / ${b.pages}` : `${first} / ${b.pages}`;
    if (b.folio.textContent !== label) b.folio.textContent = label;
    if (b.historyLoad?.marker) b.flow.style.setProperty('--book-history-x', (b.view.scrollLeft + 8) + 'px');
    b.previous.disabled = b.index === 0 && !b.historyLoad && !b.list.querySelector(olderMarker + ', ' + olderSpinner);
    b.previous.title = '이전 두 쪽 (←)';
    if (b.index === 0 && !b.previous.disabled) {
      b.previous.title = b.historyLoad ? '이전 대화 불러오는 중' : '이전 대화 불러오기 (←)';
    }
    b.previous.setAttribute('aria-label', b.previous.title);
    b.next.disabled = b.index === b.last;
    // Keep the first visible message as an anchor when older history loads.
    b.anchor = b.items.find(node => node.matches(groupSelector) &&
      Array.from(node.getClientRects()).some(r => r.width && Math.floor(pageOf(b, r.left) / 2) === b.index));
    if (b.anchor) b.anchorOffset = b.index - Math.floor(pageOf(b, b.anchor.getClientRects()[0].left) / 2);
    const saved = markRect(b, b.readingMark);
    if (!saved || Math.floor(pageOf(b, saved.left) / 2) !== b.index) {
      b.readingMark = firstVisibleMark(b);
    }
  }

  function refresh() {
    frame = 0;
    if (!enabled || !desktop.matches || !episode.test(location.pathname)) {
      closeBook();
      return;
    }
    if (book && (book.path !== location.pathname || !book.list.isConnected || !book.dock.isConnected)) closeBook();
    if (!book) {
      const parts = findParts();
      if (!parts) return;
      openBook(parts);
    }
    const b = book;
    const oldStride = b.stride;
    b.shell.toggleAttribute('data-crack-book-no-folio', !showFolio);
    b.folio.hidden = !showFolio;
    syncNotes(b);
    projectMessages(b);
    b.stride = b.view.getBoundingClientRect().width + parseFloat(getComputedStyle(b.flow).columnGap);
    if (!b.view.clientWidth || !b.dock.getClientRects().length) return;
    const resized = b.height !== b.view.clientHeight || oldStride !== b.stride;
    b.height = b.view.clientHeight;
    if (resized) dismissPreview(b);
    keepEndingTogether(b);
    const groups = b.items.filter(node => node.matches(groupSelector));
    const oldest = groups[0];
    const previousOldestId = b.oldest?.dataset.messageGroupId;
    const prepended = previousOldestId != null && oldest?.dataset.messageGroupId !== previousOldestId &&
      groups.some(group => group.dataset.messageGroupId === previousOldestId);
    const afterLoad = prepended && !b.followCaret ? b.historyLoad?.after : null;
    if (b.historyLoad && (prepended || !b.list.querySelector(olderMarker + ', ' + olderSpinner))) finishHistory(b);
    const tail = b.dock.getClientRects();
    b.pages = pageOf(b, tail[tail.length - 1].left) + 1;
    b.last = Math.floor((b.pages - 1) / 2);
    // Open at the beginning of the newest loaded message. Streaming can add
    // pages at the end without turning the reader's current spread.
    if (!b.oldest && groups.length) {
      const newest = groups.at(-1).getClientRects()[0];
      b.index = newest ? Math.floor(pageOf(b, newest.left) / 2) : b.last;
    } else if (resized || b.restoreReading || oldest !== b.oldest) {
      const r = markRect(b, b.readingMark);
      if (r) {
        b.index = Math.floor(pageOf(b, r.left) / 2);
      } else if (b.anchor) {
        const anchor = b.list.contains(b.anchor) ? b.anchor :
          groups.find(group => group.dataset.messageGroupId === b.anchor.dataset.messageGroupId);
        const first = anchor?.getClientRects()[0];
        if (first) b.index = Math.floor(pageOf(b, first.left) / 2) + b.anchorOffset;
      }
    }
    b.restoreReading = false;
    if (typeof afterLoad === 'number' && afterLoad < 0) b.index += afterLoad;
    if (b.followCaret || (resized && b.dock.contains(document.activeElement))) {
      b.index = b.last;
      b.followCaret = false;
    }
    b.oldest = oldest;
    b.flow.style.setProperty('--book-end', Math.round(b.last * b.stride) + 'px');
    displaySpread(b);
    if (afterLoad === 'turn') jumpUserTurn(b, -1, false);
  }

  function goToSpread(index, target = null, allowLoad = true) {
    if (!book) return;
    const previousIndex = book.index;
    if (book.historyLoad) {
      book.historyLoad.after = 0;
      if (index > 1) finishHistory(book);
    }
    dismissPreview(book);
    book.turnTarget?.removeAttribute('data-crack-book-turn-target');
    book.turnTarget = target;
    target?.setAttribute('data-crack-book-turn-target', '');
    if (target || index >= 0 || previousIndex !== 0) book.readingMark = target ? { element: target } : null;
    book.followCaret = false;
    book.index = index;
    displaySpread(book);
    if (allowLoad && index <= 1 && (index < previousIndex || index === 0)) {
      requestOlder(book, Math.min(0, index));
    }
  }

  function hasOpenPopup() {
    return Array.from(document.querySelectorAll(popupSelector)).some(el => el.getClientRects().length);
  }

  function enableWheelPaging(b) {
    let direction = 0;
    let distance = 0;
    let lastSample = -Infinity;
    let lastTurn = -Infinity;
    b.shell.addEventListener('wheel', event => {
      const target = event.target;
      if (!(target instanceof Element) || event.defaultPrevented || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey || !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      if (!b.view.contains(target) && target !== b.shell && !target.closest('.crack-book-turn, .crack-book-folio')) return;
      if (b.dock.contains(target) || target.closest(noPaging) || hasOpenPopup()) return;
      // An embedded scroll area keeps the wheel even at the end of its contents.
      for (let el = target; el && el !== b.view && el !== b.shell; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)) return;
      }

      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      const step = Math.sign(event.deltaY);
      const now = event.timeStamp;
      if (direction !== step || now - lastSample > 160) {
        distance = 0;
        lastTurn = -Infinity;
      }
      direction = step;
      lastSample = now;
      // A wheel notch can arrive in lines, or as a burst of small pixel deltas.
      // Let a sustained scroll keep turning, at a readable pace.
      if (now - lastTurn < 260) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? b.view.clientHeight : 1;
      distance += Math.abs(event.deltaY) * unit;
      if (distance < 24) return;
      distance = 0;
      lastTurn = now;
      const arrow = step < 0 ? b.previous : b.next;
      if (!arrow.disabled) goToSpread(b.index + step);
    }, { passive: false, signal: b.listeners.signal });
  }

  function jumpUserTurn(b, direction, allowLoad = true) {
    // b.items is in reading order. Remembering the exact message also lets
    // repeated presses visit several short turns on the same spread.
    const selected = b.turnTarget?.getClientRects()[0];
    const origin = selected && Math.floor(pageOf(b, selected.left) / 2) === b.index
      ? b.turnTarget : b.readingMark?.element;
    const current = b.items.indexOf(origin?.closest(groupSelector));
    const mark = markRect(b, b.readingMark);
    const originPage = mark ? pageOf(b, mark.left) : b.index * 2;
    const originTop = mark?.top ?? b.view.getBoundingClientRect().top;
    const first = direction > 0 ? 0 : b.items.length - 1;
    for (let i = current >= 0 ? current + direction : first; i >= 0 && i < b.items.length; i += direction) {
      const group = b.items[i];
      if (!group.matches(groupSelector)) continue;
      const row = group.querySelector(userMessageSelector);
      const rect = row?.getClientRects()[0];
      if (!rect) continue;
      const page = pageOf(b, rect.left);
      if (current < 0) {
        const before = page < originPage || (page === originPage && rect.top < originTop);
        if (before !== (direction < 0)) continue;
      }
      goToSpread(Math.floor(page / 2), row, allowLoad);
      return;
    }
    if (direction < 0 && allowLoad) requestOlder(b, 'turn');
  }

  let lastPointerSample = -Infinity;
  document.addEventListener('pointermove', event => {
    const b = book;
    if (!b || event.pointerType === 'touch' || !b.view.contains(event.target) ||
        event.timeStamp - lastPointerSample < 60 || b.height !== b.view.clientHeight) return;
    lastPointerSample = event.timeStamp;
    const mark = markAt(b, event.clientX, event.clientY);
    if (mark) b.readingMark = mark;
  }, { passive: true });

  document.addEventListener('input', event => {
    if (book?.dock.contains(event.target)) {
      book.followCaret = true;
      queueLayout();
    }
  }, true);

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && book?.hover) {
      dismissPreview(book);
      event.preventDefault();
      return;
    }
    if (!book || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) ||
        event.target.closest?.(noPaging) || book.dock.contains(document.activeElement) ||
        document.getSelection()?.isCollapsed === false ||
        hasOpenPopup()) return;
    event.preventDefault();
    event.stopPropagation();
    switch (event.key) {
      case 'ArrowLeft':  goToSpread(book.index - 1); break;
      case 'ArrowRight': goToSpread(book.index + 1); break;
      case 'PageUp':     goToSpread(book.index - 5); break;
      case 'PageDown':   goToSpread(book.index + 5); break;
      case 'ArrowUp':    jumpUserTurn(book, -1); break;
      case 'ArrowDown':  jumpUserTurn(book, 1); break;
      case 'Home':       goToSpread(0); break;
      case 'End':
        goToSpread(book.last, null, false);
        book.readingMark = { element: book.dock };
        break;
    }
  }, true);

  // Reserve recalculation for the mounted conversation. The injected folio
  // and arrows live outside the flow, so their own updates cannot loop.
  const observer = new MutationObserver(records => {
    if (!enabled || !desktop.matches || !episode.test(location.pathname)) return;
    if (book && records.some(record => {
      if (!book.list.contains(record.target)) return false;
      const el = record.target.parentElement;
      if (record.type === 'attributes') return record.target.matches('img, .wrtn-codeblock') && !record.target.closest('.crack-book-note');
      if (el?.closest('.wrtn-codeblock') || record.target.closest?.('.wrtn-codeblock')) return true;
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === Node.ELEMENT_NODE && (node.matches(noteSources) || node.querySelector(noteSources)));
    })) book.scanNotes = true;
    if (!book || !book.list.isConnected || !book.dock.isConnected ||
        records.some(record => book.flow.contains(record.target))) queueLayout();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['src', 'srcset', 'sizes', 'class', 'hidden', 'open'] });
  document.addEventListener('load', event => {
    if (book && event.target instanceof HTMLImageElement && book.list.contains(event.target) &&
        !event.target.closest('.crack-book-note')) {
      book.scanNotes = true;
      queueLayout();
    }
  }, true);
  document.fonts?.addEventListener('loadingdone', queueLayout);
  window.navigation?.addEventListener('currententrychange', queueLayout);
  window.addEventListener('urlchange', queueLayout);
  window.addEventListener('pageshow', queueLayout);
  desktop.addEventListener('change', queueLayout);

  function openSettings() {
    if (settingsDialog?.open) return;
    if (book) dismissPreview(book);
    const dialog = document.createElement('dialog');
    settingsDialog = dialog;
    dialog.className = 'crack-book-reader crack-book-settings';
    dialog.setAttribute('aria-label', '책 보기 설정');
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = '책 보기 설정';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '닫기';
    close.addEventListener('click', () => dialog.close());
    header.append(title, close);
    dialog.append(header);
    function checkbox(labelText, checked, onChange) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', () => {
        onChange(input.checked);
        if (book) book.restoreReading = true;
        queueLayout();
      });
      label.append(input, labelText);
      dialog.append(label);
    }
    checkbox('코드블록 접기', foldCode, checked => {
      foldCode = checked;
      GM_setValue('fold-code', checked);
      if (book) book.scanNotes = true;
    });
    checkbox('쪽수 표시', showFolio, checked => {
      showFolio = checked;
      GM_setValue('show-folio', checked);
    });
    const shortcuts = document.createElement('dl');
    shortcuts.className = 'crack-book-shortcuts';
    shortcuts.setAttribute('aria-label', '책 보기 단축키');
    for (const [keys, action] of [
      ['← / →', '이전 / 다음 두 쪽'],
      ['휠 위 / 아래', '이전 / 다음 두 쪽'],
      ['Page Up / Page Down', '이전 / 다음 10쪽'],
      ['↑ / ↓', '이전 / 다음 유저 입력 턴'],
      ['Home / End', '불러온 책의 첫 쪽 / 마지막 쪽'],
    ]) {
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = keys;
      description.textContent = action;
      shortcuts.append(term, description);
    }
    dialog.append(shortcuts);
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (settingsDialog === dialog) settingsDialog = null;
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  GM_registerMenuCommand('책 보기 켜기 / 끄기', () => {
    enabled = !enabled;
    GM_setValue('enabled', enabled);
    queueLayout();
  });
  GM_registerMenuCommand('책 보기 설정', openSettings);
  queueLayout();
})();
