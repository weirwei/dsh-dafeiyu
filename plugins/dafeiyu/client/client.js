// Browser half of dsh-dafeiyu (the mobile chat UI): a WeChat-style composer on phones.
//
// Phone only: active while `(max-width: 767px) and (pointer: coarse)` matches; on desktop the
// plugin adds nothing to the page. Everything is CSS over the host's composer plus one panel
// element of our own in <body>. We never move or remove host (React-owned) nodes:
//   - the composer's row containers become `display: contents`, so the input, the + button
//     and the send button line up in one row;
//   - + opens our tile panel instead of the host's slash menu; the panel's "指令" tile opens
//     the host's slash menu by typing "/" into the editor;
//   - photo/camera/file tiles hand picked files to the host's own attachment pipeline by
//     dispatching a drop event, the same path as dragging files onto the desktop page.
//
// Selectors rely on stable hooks (data-composer-*, data-slot names) and on the CSS-module
// class suffixes (`_row`, `_add`, `_primary`, ...). If the composer card is not found the
// plugin does nothing, so a host upgrade that renames things degrades to the stock UI.
//
// Hand-written in the host's module format (no build step), like dsh-logseq-sync.
window.__ModuleLoader__.load({
  id: 'dsh-dafeiyu',
  factory: () => {
    const module = { exports: {} }

    const MQ = '(max-width: 767px) and (pointer: coarse)'
    const ROOT_ATTR = 'data-mc'
    const PANEL_ATTR = 'data-mc-panel'
    const PANEL_HEIGHT = 248

    const CARD = '[data-composer-card]'
    const ADD = `${CARD} button[class*="_add"]`
    const zh = /^zh/i.test(navigator.language || '')
    const T = zh
      ? {
          album: '相册', camera: '拍摄', file: '文件', more: '指令', waiting: '[等你回复]', running: '正在输入…',
          memeAdd: '添加', memeBadType: '只支持 jpg / png / gif / webp', memeTooBig: '图片超过 8MB',
          memeAdding: (i, n) => n > 1 ? `正在添加表情 ${i}/${n}…` : '正在添加表情…',
          memeAdded: (n) => `已添加 ${n} 个表情`,
          memeAddedUnnamed: (n) => `已添加 ${n} 个表情，部分没识别出描述，可以让大肥鱼补一下`,
          memeFailed: (e) => '添加失败：' + e,
        }
      : {
          album: 'Photos', camera: 'Camera', file: 'File', more: 'Commands', waiting: '[Waiting for you]', running: 'Typing…',
          memeAdd: 'Add', memeBadType: 'Only jpg / png / gif / webp', memeTooBig: 'Image is over 8MB',
          memeAdding: (i, n) => n > 1 ? `Adding sticker ${i}/${n}…` : 'Adding sticker…',
          memeAdded: (n) => `Added ${n} sticker(s)`,
          memeAddedUnnamed: (n) => `Added ${n} sticker(s); some have no description yet`,
          memeFailed: (e) => 'Add failed: ' + e,
        }

    /** Host chat clock labels: "11:24", "12月6日 11:24", "2025年12月6日 11:24" → epoch ms. */
    function parseClock(label) {
      if (!label) return undefined
      const m = /(?:(\d{4})年)?(?:(\d{1,2})月(\d{1,2})日)?\s*(\d{1,2}):(\d{2})/.exec(label)
      if (!m) return undefined
      const now = new Date()
      const y = m[1] ? +m[1] : now.getFullYear()
      const mo = m[2] ? +m[2] - 1 : now.getMonth()
      const d = m[3] ? +m[3] : now.getDate()
      return new Date(y, mo, d, +m[4], +m[5]).getTime()
    }

    // Assistant avatar: "大肥鱼", the community's maid whale girl (DeepSeek-chan fan art,
    // personal non-commercial use; source and crop in assets/README.md)
    const AVATAR = 'data:image/jpeg;base64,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'

    const R = `html[${ROOT_ATTR}]`
    const CSS = `
/* ---- palette: the host's own theme tokens, so light/dark and theme switches just work.
   Declared on <body>: that is where the host sets its theme tokens (data-ds-dark-theme),
   and both the composer and our panel live under it ---- */
${R} body {
  --mc-bar: var(--dsw-specific-sidebar-fill, #f9fafb);
  --mc-line: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  --mc-field: var(--dsw-alias-bg-layer-2, #fff);
  --mc-field-border: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  --mc-text: var(--dsw-alias-label-primary, #0f1115);
  --mc-muted: var(--dsw-alias-button-contrast-fill, #61666b);
  --mc-hint: color-mix(in srgb, var(--mc-text) 35%, transparent);
  --mc-accent: var(--dsw-alias-state-business-primary, #4176e6);
  --mc-on-accent: var(--dsw-alias-label-primary-foreground, #fff);
  --mc-tile: var(--dsw-alias-bg-layer-2, #fff);
  --mc-tile-active: var(--dsw-alias-interactive-bg-hover-solid, #f1f3f5);
}

/* ---- input bar ---------------------------------------------------------------------- */
${R} ${CARD} {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 10px !important;
  border: none !important;
  border-radius: 0 !important;
  background: var(--mc-bar) !important;
  /* the bar reads as one band across the whole screen and down to the bottom edge (over the
     host's stats line too), like WeChat. Painted with a shadow clipped to the sides and
     bottom, so the card's own layout box and the host column stay untouched. */
  /* first shadow is the band, the second (drawn under it, 0.5px higher) shows only as the
     hairline on top. Shadows never add scroll overflow, and the card stays unpositioned so
     the host's stats line below still paints over the band. */
  box-shadow: none !important;
  /* stacking context for the band below, without clipping the card's own popups (the
     slash menu and mention list open above the card and must stay visible) */
  isolation: isolate;
}
${R} ${CARD}::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  box-shadow: 0 0 0 100vmax var(--mc-bar), 0 -1px 0 100vmax var(--mc-line);
  clip-path: inset(-1px -100vmax -100vmax -100vmax);
}
/* the isolated card is a backdrop root, so the host's frosted menus above it would blur
   nothing and read as see-through: give them a solid surface on phones */
${R} ${CARD} [data-composer-overlay] :has(> [role="listbox"]),
${R} ${CARD} [data-composer-overlay] :has(> [role="menu"]) {
  background: var(--dsw-alias-bg-layer-1, #fff) !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
${R} ${CARD} > [class*="_row"],
${R} ${CARD} [class*="_tools"],
${R} ${CARD} [class*="_trailing"] { display: contents !important; }

/* text field: rounded like the host's message bubbles, one line when empty, grows to ~5 lines */
${R} ${CARD} [data-input-scroll] {
  order: 2;
  flex: 1 1 0;
  min-width: 0;
  min-height: 36px;
  max-height: 124px !important;
  padding: 7px 10px !important;
  box-sizing: border-box;
  background: var(--mc-field);
  box-shadow: inset 0 0 0 0.5px var(--mc-field-border);
  border-radius: 18px;
  padding-left: 14px !important;
  padding-right: 14px !important;
  overflow-y: auto;
}
${R} ${CARD} [data-composer-input],
${R} ${CARD} [data-composer-placeholder] {
  font-size: 17px !important;
  line-height: 22px !important;
}
${R} ${CARD} [data-composer-input] {
  min-height: 22px !important;
  padding: 0 !important;
}
${R} ${CARD} [data-composer-placeholder] { left: 0 !important; top: 0 !important; }
/* WeChat shows no hint; keep a short one instead of the host's long instruction text */
${R} ${CARD} [data-composer-placeholder] { font-size: 0 !important; color: transparent !important; }
${R} ${CARD} [data-composer-placeholder]::after {
  content: '${zh ? '发消息' : 'Message'}';
  font-size: 17px;
  color: var(--mc-hint);
}
${R} ${CARD} [data-composer-placeholder] {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  right: 10px;
}

/* + and send share the right edge; send replaces + once there is something to send */
${R} ${ADD} {
  order: 4;
  flex: none;
  /* 28px visible circle, 36px tap target via the transparent margin ring */
  width: 28px !important;
  height: 28px !important;
  margin: 4px 2px !important;
  padding: 0 !important;
  border-radius: 50% !important;
  background: transparent !important;
  border: 1.5px solid var(--mc-muted) !important;
  color: var(--mc-muted) !important;
}
${R} ${ADD} svg { width: 14px; height: 14px; }
${R} ${CARD} button[class*="_primary"] {
  order: 5;
  flex: none;
  width: auto !important;
  min-width: 52px;
  height: 32px !important;
  margin: 2px 0 !important;
  padding: 0 12px !important;
  border-radius: 16px !important;
  background: var(--mc-accent) !important;
  color: var(--mc-on-accent) !important;
  font-size: 15px;
}
${R} ${CARD} button[class*="_primary"][disabled] { display: none !important; }
/* + hides only while there is typed text (data-mc-typed, kept by JS: the host also drops
   its placeholder for attachments, so that can't tell); with only attachments both show,
   so a second photo can still be added */
${R}[data-mc-typed] ${CARD} button[class*="_add"] { display: none !important; }
/* the send arrow becomes the word 发送. While a turn runs the host swaps the same button
   to a stop icon (only the label and the icon change), so match on the arrow's path. */
${R} ${CARD} button[class*="_primary"]:has(path[d^="M8.3125"]) svg { display: none; }
${R} ${CARD} button[class*="_primary"]:has(path[d^="M8.3125"])::after { content: '${zh ? '发送' : 'Send'}'; }
${R} ${CARD} button[class*="_primary"]:not(:has(path[d^="M8.3125"])) {
  min-width: 32px !important;
  width: 32px !important;
  padding: 0 !important;
  border-radius: 50% !important;
}

/* secondary controls (permission, plan, model, plugin buttons) only show while the panel is
   open, as a strip above the tiles; they stay host-rendered so their menus keep working */
${R} ${CARD} [class*="_modes"],
${R} ${CARD} [class*="_standardControls"],
${R} ${CARD} [data-slot="conversation.input.left"] > *,
${R} ${CARD} [class*="_activity"] { display: none !important; }
/* dsh-meme's 😊 button (it lives in the input.left slot): kept, between the field and + */
${R} ${CARD} [data-slot="conversation.input.left"] > :has(.meme-trigger) { display: contents !important; }
${R} ${CARD} .meme-trigger {
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  order: 3;
  flex: none;
  width: 32px !important;
  height: 32px !important;
  margin: 2px 0 !important;
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  color: var(--mc-muted) !important;
}
${R} ${CARD} .meme-trigger svg { width: 26px !important; height: 26px !important; }
/* line break before the strip, so it never shares the input's line */
${R}[${PANEL_ATTR}] ${CARD}::after {
  content: '';
  order: 5;
  flex-basis: 100%;
  height: 0;
}
${R}[${PANEL_ATTR}] ${CARD} [class*="_modes"],
${R}[${PANEL_ATTR}] ${CARD} [class*="_standardControls"] {
  display: flex !important;
  order: 6;
  align-items: center;
  gap: 4px;
}
${R}[${PANEL_ATTR}] ${CARD} [class*="_standardControls"] { margin-left: auto; }
${R} ${CARD} [class*="_activity"]:has(> [data-slot] > *) { display: flex !important; order: 1; flex-basis: 100%; }

/* attachment previews: one horizontally scrolling line above the bar */
${R} ${CARD} [data-slot="conversation.input.attachments"] > * {
  order: 0;
  flex-basis: 100%;
  flex-wrap: nowrap !important;
  overflow-x: auto;
}

/* the host's own bottom padding/margins around the card */
${R} [data-composer-dock] { order: 9; flex-basis: 100%; }
/* clip-path makes the card a stacking context that paints over later siblings; lift the
   host's stats line (turns · tokens · context) back above the band */
${R} [data-composer-card] ~ [data-composer-dock] { position: relative; z-index: 1; }
${R}[${PANEL_ATTR}] ${CARD} { margin-bottom: ${PANEL_HEIGHT}px !important; }


/* ---- chat page: message bubbles --------------------------------------------------------
   Items in the host's chat flow carry data-chat-flow-kind (user, assistant-step, tool-call,
   turn-process, turn-tail, context). Process details (thinking, context, tool calls) stay in
   the 轨迹 tab: here only the user's words, the assistant's replies and the cards a tool
   presents outside the process group (schedule, approvals) are shown. */
${R} body { --mc-chat-bg: color-mix(in srgb, var(--mc-text) 4%, var(--dsw-alias-bg-base, #fff)); --mc-bubble: var(--dsw-alias-bg-layer-2, #fff); }
${R} [data-conversation-scroll] { background: var(--mc-chat-bg); }
/* chat column: phone-width gutters instead of the desktop's 32px */
${R} [data-chat-flow]:not([data-step-process-content]) { padding-left: 0 !important; padding-right: 0 !important; }
${R} [data-chat-flow]:not([data-step-process-content]) { margin-left: -20px !important; margin-right: -20px !important; width: auto !important; max-width: none !important; }
${R} [data-chat-flow-kind="turn-process"],
${R} [data-chat-flow] [data-step-process],
${R} [data-chat-flow-kind="user"] [data-clock="start"] { display: none !important; }

/* turn tail (copy / like / branch / usage / time): hidden; tap a reply to show it */
${R} [data-chat-flow-kind="turn-tail"]:not([data-mc-show]) { display: none !important; }
${R} [data-chat-flow-kind="turn-tail"][data-mc-show] { padding-left: 46px; }

/* user: right, brand-coloured bubble */
${R} [data-chat-flow-kind="user"] [data-message-bubble] {
  background: var(--mc-accent) !important;
  color: var(--mc-on-accent) !important;
  border-radius: 18px 18px 4px 18px !important;
  padding: 8px 12px !important;
  margin-left: 46px;
}
${R} [data-chat-flow-kind="user"] [data-message-bubble] a { color: inherit !important; text-decoration: underline; }

/* assistant: avatar on the left, bubble beside it */
${R} [data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]:not([data-turn-process-member]) {
  position: relative;
  padding-left: 46px;
  padding-right: 34px;
  min-height: 40px;
}
${R} [data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]:not([data-turn-process-member])::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: center / cover no-repeat url("${AVATAR}");
}
${R} [data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]:not([data-turn-process-member]) > [data-slot="conversation.chat.node"] > * {
  width: fit-content;
  max-width: 100%;
  box-sizing: border-box;
  background: var(--mc-bubble);
  border-radius: 4px 18px 18px 18px;
  padding: 8px 12px;
}
/* consecutive replies in one turn: one avatar, bubbles stacked */
${R} [data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]:not([data-turn-process-member]) + [data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]:not([data-turn-process-member])::before { display: none; }
${R} [data-chat-flow-kind="assistant-step"] [data-text-interaction-source] > :first-child { margin-top: 0 !important; }
${R} [data-chat-flow-kind="assistant-step"] [data-text-interaction-source] > :last-child { margin-bottom: 0 !important; }

/* cards a tool shows in the chat (schedule, approvals): aligned with the bubbles */
${R} [data-chat-flow-kind="tool-call"]:not([data-turn-process-member]) { padding-left: 46px; padding-right: 34px; }


/* ---- chat page: time separators (set by JS when 5+ minutes passed since the last message) */
${R} [data-chat-flow-kind="user"][data-mc-time]::before {
  content: attr(data-mc-time);
  display: block;
  margin: 6px 0 12px;
  text-align: center;
  font-size: 12px;
  color: var(--mc-hint);
}

/* ---- chat page: header — centred title, compact 对话/轨迹 switch on the right ---------- */
${R} [data-slot="conversation.session.header"] [class*="_titleRow"] { justify-content: center; position: relative; }
/* title centred on the screen, not on the row (the row is offset by the back button) */
${R} [data-slot="conversation.session.header"] [class*="_titleCluster"] {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: calc(100vw - 192px);
  max-width: none;
  padding: 0;
  box-sizing: border-box;
  /* --mc-title-shift: screen centre minus row centre, kept by JS (annotate) */
  transform: translate(calc(-50% + var(--mc-title-shift, 0px)), var(--mc-title-dy, 0px));
  justify-content: center;
  align-items: center;
  pointer-events: none;
}
${R} [data-slot="conversation.session.header"] [class*="_titleCluster"] nav[aria-label] { pointer-events: auto; min-width: 0; }
${R} [data-slot="conversation.session.header"] [class*="_titleRow"] { min-height: 40px; }
${R} [data-slot="conversation.session.header"] nav[aria-label] { font-size: 17px; font-weight: 600; justify-content: center; }
${R} [data-slot="conversation.session.header"] [class*="_headerActions"] { display: none !important; }
${R} [data-slot="conversation.session.header"] [class*="_headerUtilities"] { position: absolute; right: 44px; top: 50%; transform: translateY(calc(-50% + var(--mc-title-dy, 0px))); }
${R} [data-slot="conversation.session.header"] [data-conversation-header-corner] { position: absolute; right: 4px; top: 50%; transform: translateY(calc(-50% + var(--mc-title-dy, 0px))); }
${R} [data-slot="conversation.session.header"] [class*="_tabs"] {
  display: flex;
  justify-content: center;
  padding: 0 0 6px !important;
  border: none !important;
  min-height: 0 !important;
}
${R} [data-conversation-tabs] {
  background: var(--mc-chat-bg);
  border-radius: 8px;
  padding: 2px;
  gap: 0 !important;
}
${R} [data-conversation-tabs] [role="tab"] {
  height: 26px !important;
  min-height: 0 !important;
  margin: 0 !important;
  display: inline-flex !important;
  align-items: center;
  box-sizing: border-box;
  padding: 0 14px !important;
  font-size: 13px !important;
  border-radius: 6px !important;
  border: none !important;
}
${R} [data-conversation-tabs] [role="tab"]::after { display: none !important; }
${R} [data-conversation-tabs] [role="tab"][aria-selected="true"] { background: var(--mc-bubble); box-shadow: 0 0 0 0.5px var(--mc-field-border); color: var(--mc-text) !important; }
${R} [data-slot="conversation.session.header"] [class*="_viewsMore"] { display: none !important; }
/* the layout's open-sidebar button becomes a back chevron (the session list is "home") */
${R} button[data-sidebar-opener] svg { display: none; }
${R} button[data-sidebar-opener]::before {
  content: '';
  width: 22px;
  height: 22px;
  background: currentColor;
  -webkit-mask: center / contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 5l-7 7 7 7'/%3E%3C/svg%3E");
          mask: center / contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 5l-7 7 7 7'/%3E%3C/svg%3E");
}

/* ---- session list: the sidebar drawer, full screen, styled as a chat list ------------- */
${R} [data-sidebar-drawer="true"] [class*="_sidebarCol"],
${R} [data-shortcut-modal="sidebar"] { width: 100vw !important; max-width: none !important; }
${R} [data-shortcut-modal="sidebar"] { background: var(--dsw-alias-bg-base, #fff) !important; }
${R} [data-shortcut-modal="sidebar"] [class*="_logoRow"] [class*="_brandIdentity"] { visibility: hidden; }
${R} [data-shortcut-modal="sidebar"] [class*="_logoRow"] { position: relative; }
${R} [data-shortcut-modal="sidebar"] [class*="_logoRow"]::after {
  content: '${zh ? '聊天' : 'Chats'}';
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-size: 17px;
  font-weight: 600;
  color: var(--mc-text);
  pointer-events: none;
}
${R} [data-shortcut-modal="sidebar"] [class*="_newSessionShortcut"] { display: none !important; }
${R} [data-shortcut-modal="sidebar"] [class*="_newSession"]:not([class*="_newSessionRow"]):not([class*="Label"]):not([class*="Content"]) {
  height: 40px !important;
  border-radius: 20px !important;
  background: var(--mc-accent) !important;
  color: var(--mc-on-accent) !important;
  border: none !important;
  box-shadow: none !important;
}
/* 插件 / 插件市场 / 自动化任务 / 更多: chips that wrap to a second row when they don't fit.
   Not a scroller: meow-smooth sets touch-action: pan-y on the whole sidebar, so a sideways
   scroll would be dead on touch. */
${R} [data-shortcut-modal="sidebar"] nav[class*="_panelList"] {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap !important;
  gap: 8px;
  padding: 4px 12px 10px !important;
}
${R} [data-shortcut-modal="sidebar"] nav[class*="_panelList"] > * { flex: none; }
${R} [data-shortcut-modal="sidebar"] nav[class*="_panelList"] [class*="_panelRow"] {
  height: 32px !important;
  padding: 0 12px !important;
  border-radius: 16px !important;
  background: var(--mc-chat-bg) !important;
  gap: 6px;
  font-size: 13px;
}
${R} [data-shortcut-modal="sidebar"] [class*="_panelUnpin"] { display: none !important; }
/* workspace rows become section headers */
${R} [data-shortcut-modal="sidebar"] [data-row-key^="workspace:"] {
  height: 30px !important;
  font-size: 13px !important;
  color: var(--mc-muted) !important;
  background: none !important;
}
${R} [data-shortcut-modal="sidebar"] [data-row-key^="workspace:"] [class*="_title"] { font-size: 13px !important; font-weight: 500; }
/* session rows: avatar, title + subtitle, time on the right */
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"] {
  position: relative;
  height: 68px !important;
  min-height: 68px !important;
  padding: 0 12px 0 70px !important;
  margin: 0 !important;
  border-radius: 0 !important;
  align-items: center !important;
  box-sizing: border-box;
}
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"][data-mc-state] { align-items: flex-start !important; padding-top: 13px !important; }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"]::before {
  content: '';
  position: absolute;
  left: 14px;
  top: 12px;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: center / cover no-repeat url("${AVATAR}");
}
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"]::after {
  content: attr(data-mc-sub);
  position: absolute;
  left: 70px;
  right: 16px;
  top: 38px;
  font-size: 13px;
  color: var(--mc-hint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"][data-mc-state="waiting"]::after { color: var(--dsw-alias-state-error-primary, #ec1313); }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"][data-mc-state="running"]::after { color: var(--mc-accent); }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"] [class*="_title"] { font-size: 16px !important; color: var(--mc-text); }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"] [class*="_time"] { font-size: 12px !important; color: var(--mc-hint) !important; }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"] [class*="_rowQuickActions"] { display: none !important; }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"] { box-shadow: inset 0 -0.5px 0 var(--mc-line); }
${R} [data-shortcut-modal="sidebar"] [data-row-key^="session:"][aria-selected="true"] { background: var(--mc-chat-bg) !important; }


/* ---- new chat: an empty chat page instead of the brand hero ---------------------------
   Gray chat background, the input bar at the bottom, workspace / mode pickers kept as a
   small row above it (the persona depends on the workspace), title "新会话" on top. */
${R} [data-content-phase="hero"] [data-conversation-scroll] {
  background: var(--mc-chat-bg) !important;
  justify-content: flex-end !important;
}
${R} [data-content-phase="hero"] [data-home-whale],
${R} [data-content-phase="hero"] [class*="_composerHero"] > :has([data-slot="conversation.hero.brand.mark"]) { display: none !important; }
${R} [data-content-phase="hero"] [class*="_composerHero"] { gap: 0 !important; padding-bottom: 0 !important; margin: 0 !important; }
${R} [data-content-phase="hero"] [class*="_heroWorkspaceRow"] {
  display: flex !important;
  justify-content: center !important;
  align-self: stretch !important;
  width: 100% !important;
  box-sizing: border-box;
  gap: 4px !important;
  padding: 0 0 8px !important;
  margin: 0 !important;
  font-size: 13px;
  opacity: 0.85;
}
${R} [data-content-phase="hero"] [class*="_heroOptions"]:not(:has(* *)) { display: none !important; }
${R} [data-content-phase="hero"] [class*="_heroWorkspaceRow"] > * { margin-left: 0 !important; margin-right: 0 !important; }
${R} [data-content-phase="hero"] [class*="_heroWorkspaceRow"] button { font-size: 13px !important; height: 28px !important; padding: 0 10px !important; border-radius: 14px !important; background: var(--mc-bubble) !important; }
${R} [data-content-phase="hero"] [class*="_heroWorkspaceRow"] button svg { width: 14px; height: 14px; }
/* the hero card sits mid-page; down here it is a normal bottom bar */
${R} [data-content-phase="hero"]::before {
  content: '${zh ? '新会话' : 'New chat'}';
  /* the layout's top bar (‹ and the right-panel button) is 40px above this body */
  position: absolute;
  top: -40px;
  left: 0;
  right: 0;
  height: 50px;
  line-height: 50px;
  text-align: center;
  font-size: 17px;
  font-weight: 600;
  color: var(--mc-text);
  pointer-events: none;
  z-index: 1;
}

/* ---- dsh-meme sticker board: four columns across the phone ---------------------------- */
${R} .meme-picker .mc-meme-add {
  display: flex !important;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-style: dashed !important;
  color: var(--mc-muted);
  font-size: 12px;
  background: var(--mc-chat-bg) !important;
}
${R} .meme-picker .mc-meme-add svg { width: 26px; height: 26px; }
.mc-toast {
  position: fixed;
  left: 50%;
  bottom: calc(96px + env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 100;
  max-width: 80vw;
  padding: 8px 14px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.78);
  color: #fff;
  font-size: 14px;
  line-height: 20px;
  pointer-events: none;
}
${R} .meme-picker .mp-cell { box-sizing: border-box !important; flex: 0 0 calc((100% - 25px) / 4) !important; width: auto !important; height: auto !important; aspect-ratio: 1 / 1; }
/* long press shows our info card instead of iOS text selection / callout */
${R} .meme-picker, ${R} .meme-picker * { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }
${R} .meme-picker input, ${R} .meme-picker textarea { -webkit-user-select: text !important; user-select: text !important; }
/* dsh-meme's hover preview opens right of the cell: off screen on a phone, and it flashes on tap */
${R} .mp-hover { display: none !important; }
.mc-meme-info {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  z-index: 120;
  box-sizing: border-box;
  width: min(200px, 60vw);
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--mc-field);
  color: var(--mc-text);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
  pointer-events: none;
  text-align: center;
}
.mc-meme-info-img { width: 100%; height: min(120px, 22vh); background: center / contain no-repeat; }
.mc-meme-info-tag { display: inline-block; margin-top: 8px; padding: 1px 8px; border-radius: 9px; font-size: 12px; line-height: 18px; color: var(--mc-muted); border: 1px solid currentColor; }
.mc-meme-info-cap { margin-top: 6px; font-size: 14px; line-height: 20px; word-break: break-word; }
.mc-meme-info-file { margin-top: 4px; font-size: 11px; line-height: 16px; color: var(--mc-muted); word-break: break-all; }

/* ---- + panel ------------------------------------------------------------------------ */
.mc-panel {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  height: ${PANEL_HEIGHT}px;
  padding: 20px 16px calc(12px + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background: var(--mc-bar);
  display: none;
  grid-template-columns: repeat(4, 1fr);
  grid-auto-rows: min-content;
  row-gap: 18px;
}
${R}[${PANEL_ATTR}] .mc-panel { display: grid; }
.mc-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  border: none;
  background: none;
  padding: 0;
  font-size: 13px;
  color: var(--mc-muted);
  -webkit-tap-highlight-color: transparent;
}
.mc-tile > span:first-child {
  width: 60px;
  height: 60px;
  border-radius: 16px;
  background: var(--mc-tile);
  box-shadow: inset 0 0 0 0.5px var(--mc-field-border);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--mc-text);
}
.mc-tile:active > span:first-child { background: var(--mc-tile-active); }
.mc-tile svg { width: 28px; height: 28px; }

`

    const ICONS = {
      album:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5-9 9"/></svg>',
      camera:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
      file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
      more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M7 9l-3 3 3 3M17 9l3 3-3 3M14 5l-4 14"/></svg>',
    }

    /** Hand files to the host attachment pipeline: the same drop path as desktop drag-and-drop. */
    function injectAsDrop(files) {
      try {
        const transfer = new DataTransfer()
        for (const file of Array.from(files)) transfer.items.add(file)
        document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
        return true
      } catch (error) {
        console.warn('[mobile-chat] drop injection failed', error)
        return false
      }
    }

    function pick({ accept, capture }) {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = !capture
      if (accept) input.accept = accept
      if (capture) input.setAttribute('capture', capture)
      input.style.display = 'none'
      const cleanup = () => input.remove()
      input.addEventListener('change', () => {
        if (input.files && input.files.length > 0) injectAsDrop(input.files)
        cleanup()
      })
      input.addEventListener('cancel', cleanup)
      document.body.appendChild(input)
      input.click()
    }

    let toastTimer
    function toast(text, ms = 2200) {
      let el = document.querySelector('.mc-toast')
      if (!el) {
        el = document.createElement('div')
        el.className = 'mc-toast'
        el.setAttribute('role', 'status')
        document.body.append(el)
      }
      el.textContent = text
      clearTimeout(toastTimer)
      if (ms > 0) toastTimer = setTimeout(() => el.remove(), ms)
    }

    // ---- custom stickers: the "+" cell in dsh-meme's board ----------------------------------
    // Uses dsh-meme's own admin API (same origin, same as its settings panel): `recognize`
    // asks the vision model for tag / caption / keywords, `upload` stores the original bytes
    // (GIFs keep their animation) into the user's 「我的收藏」 library.
    const MEME_API = '/dsh-memes-api'
    const MEME_TAG_FALLBACK = 'daily'
    // dsh-meme's own mood names (its TAG_ZH), for the long-press info card
    const MEME_TAG_ZH = {
      angry: '生气', happy: '开心', sad: '难过', shy: '害羞', confused: '困惑', daily: '日常',
      surprised: '惊讶', sleep: '睡觉', meow: '喵喵', morning: '早上好', work: '上班',
      like: '喜欢', see: '看看', reply: '回复', sigh: '叹气', baka: '笨蛋',
      fool: '傻瓜', givemoney: '给钱', color: '彩色', cpu: 'CPU',
    }
    async function memeApi(body) {
      const res = await fetch(MEME_API, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status }))
      if (!data.ok) throw new Error(data.error || 'HTTP ' + res.status)
      return data
    }
    function readBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
        reader.onerror = () => reject(reader.error ?? new Error('read failed'))
        reader.readAsDataURL(file)
      })
    }
    function stickerFileName(file) {
      const ext = (/\.(jpe?g|png|gif|webp)$/i.exec(file.name)?.[1] ?? /image\/(jpeg|png|gif|webp)/.exec(file.type)?.[1] ?? 'jpg').toLowerCase()
      return 'sticker.' + (ext === 'jpeg' ? 'jpg' : ext)
    }
    async function addStickers(files) {
      const list = Array.from(files).filter((f) => /^image\/(jpeg|png|gif|webp)$/.test(f.type) || /\.(jpe?g|png|gif|webp)$/i.test(f.name))
      if (list.length === 0) return toast(T.memeBadType)
      let ok = 0
      let unnamed = 0
      for (const [i, file] of list.entries()) {
        toast(T.memeAdding(i + 1, list.length), 0)
        try {
          if (file.size > 8 * 1024 * 1024) throw new Error(T.memeTooBig)
          const fileName = stickerFileName(file)
          const dataBase64 = await readBase64(file)
          let meta
          try {
            meta = await memeApi({ op: 'recognize', fileName, dataBase64 })
          } catch {
            meta = { tag: MEME_TAG_FALLBACK, caption: '', keywords: '' }
            unnamed++
          }
          await memeApi({ op: 'upload', tag: meta.tag || MEME_TAG_FALLBACK, fileName, dataBase64, caption: meta.caption || '', keywords: meta.keywords || '' })
          ok++
        } catch (error) {
          toast(T.memeFailed(error?.message ?? String(error)), 3500)
          await new Promise((r) => setTimeout(r, 1200))
        }
      }
      if (ok > 0) toast(unnamed > 0 ? T.memeAddedUnnamed(ok) : T.memeAdded(ok), 3000)
      // dsh-meme's board caches its list: close and reopen it to show the new stickers
      const trigger = document.querySelector('.meme-trigger')
      if (ok > 0 && trigger && document.querySelector('.meme-picker')) {
        trigger.click()
        setTimeout(() => trigger.click(), 150)
      }
    }
    function ensureMemeAddCell() {
      const grid = document.querySelector('.meme-picker .mp-grid')
      if (!grid || grid.querySelector('.mc-meme-add')) return
      const cell = document.createElement('button')
      cell.type = 'button'
      cell.className = 'mp-cell mc-meme-add'
      cell.setAttribute('aria-label', T.memeAdd)
      cell.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><span>' + T.memeAdd + '</span>'
      cell.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'image/jpeg,image/png,image/gif,image/webp'
        input.multiple = true
        input.style.display = 'none'
        input.addEventListener('change', () => {
          const files = input.files
          input.remove()
          if (files && files.length) addStickers(files)
        })
        input.addEventListener('cancel', () => input.remove())
        document.body.append(input)
        input.click()
      })
      grid.prepend(cell)
    }

    const name = 'dsh-dafeiyu'
    const inject = []

    function apply(ctx) {
      if (window.__dshMobileChatDispose) window.__dshMobileChatDispose()
      const disposers = []
      const root = document.documentElement

      const style = document.createElement('style')
      style.dataset.mobileChat = ''
      style.textContent = CSS
      document.head.append(style)
      disposers.push(() => style.remove())

      const panel = document.createElement('div')
      panel.className = 'mc-panel'
      panel.setAttribute('role', 'menu')
      const tiles = [
        ['album', () => pick({ accept: 'image/*' })],
        ['camera', () => pick({ accept: 'image/*', capture: 'environment' })],
        ['file', () => pick({})],
        ['more', () => openHostMenu()],
      ]
      for (const [key, run] of tiles) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'mc-tile'
        b.setAttribute('role', 'menuitem')
        b.dataset.mcTile = key
        b.innerHTML = `<span>${ICONS[key]}</span><span>${T[key]}</span>`
        b.addEventListener('click', () => {
          closePanel()
          // synchronous on purpose: iOS only opens a file picker or focuses an input from
          // inside the user's tap
          run()
        })
        panel.append(b)
      }
      document.body.append(panel)
      disposers.push(() => panel.remove())

      const isOpen = () => root.hasAttribute(PANEL_ATTR)
      function openPanel() {
        document.activeElement?.blur?.()
        root.setAttribute(PANEL_ATTR, '')
      }
      function closePanel() {
        root.removeAttribute(PANEL_ATTR)
      }
      // 指令: type "/" into the editor, exactly what a user would do; the host's slash menu
      // (commands, goal, plan, file…) opens from its own input trigger. Clicking the host's
      // + button from script was unreliable on iOS: that menu only opens while the editor
      // holds a live selection, which a programmatic click outside the gesture doesn't give.
      // Runs synchronously inside the tile tap, so iOS also raises the keyboard.
      function openHostMenu() {
        const editor = document.querySelector(`${CARD} [data-composer-input]`)
        if (!editor) return
        editor.focus()
        const sel = window.getSelection()
        sel?.selectAllChildren(editor)
        sel?.collapseToEnd()
        const text = editor.textContent ?? ''
        const prefix = text === '' || /\s$/.test(text) ? '' : ' '
        if (!document.execCommand('insertText', false, prefix + '/')) {
          editor.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: prefix + '/', bubbles: true, cancelable: true }))
        }
      }

      // + opens our panel instead of the host menu (capture phase, before React sees it)
      const onClick = (event) => {
        if (!root.hasAttribute(ROOT_ATTR)) return
        const target = event.target instanceof Element ? event.target : null
        if (!target) return
        if (target.closest(ADD)) {
          event.preventDefault()
          event.stopPropagation()
          isOpen() ? closePanel() : openPanel()
          return
        }
        // tapping the text field, or anywhere outside the bar and panel, closes the panel;
        // host menus opened from the strip render in popovers outside the card, keep those
        if (isOpen() && !target.closest('.mc-panel') && !target.closest(`${CARD} [class*="_modes"], ${CARD} [class*="_standardControls"]`) && !target.closest('[role="menu"], [role="listbox"], [popover]')) {
          closePanel()
        }
      }
      document.addEventListener('click', onClick, true)
      disposers.push(() => document.removeEventListener('click', onClick, true))
      const onFocus = (event) => {
        if (isOpen() && event.target instanceof Element && event.target.closest('[data-composer-input]')) closePanel()
      }
      document.addEventListener('focusin', onFocus, true)
      disposers.push(() => document.removeEventListener('focusin', onFocus, true))

      // meow-smooth focuses the editor on any non-button pointerdown inside the composer card
      // (document capture). dsh-meme's board renders inside the card, so tapping a sticker
      // raised the keyboard and the layout jump ate the tap. Stop board taps one level earlier
      // (window capture); the search field keeps its keyboard because it focuses natively.
      // dsh-meme's own pointerdown listener only handles taps outside the board.
      const onBoardDown = (event) => {
        if (!root.hasAttribute(ROOT_ATTR)) return
        const target = event.target instanceof Element ? event.target : null
        if (target?.closest('.meme-picker') && !target.closest('input, textarea')) event.stopPropagation()
      }
      window.addEventListener('pointerdown', onBoardDown, true)
      disposers.push(() => window.removeEventListener('pointerdown', onBoardDown, true))

      // long press a sticker: an info card (big image, mood tag, caption, file name) while the
      // finger stays down; release hides it and the tap does not send. Moving cancels (scroll).
      let memeInfoByPath = null
      let memeInfoLoading = null
      const memePathOf = (url) => { try { return decodeURIComponent(new URL(url, location.href).pathname) } catch { return url } }
      const loadMemeInfo = () => {
        memeInfoLoading ??= fetch(MEME_API + '?packId=all', { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((res) => { memeInfoByPath = new Map((res?.memes ?? []).map((m) => [memePathOf(m.url), m])) })
          .catch(() => {})
          .finally(() => { memeInfoLoading = null })
        return memeInfoLoading
      }
      let press = null
      let infoCard = null
      let swallowClick = 0
      const hideInfo = () => { infoCard?.remove(); infoCard = null }
      const cancelPress = () => { if (press) clearTimeout(press.timer); press = null }
      const showInfo = (cell) => {
        const url = /url\(["']?(.*?)["']?\)/.exec(cell.style.backgroundImage)?.[1]
        if (!url) return
        const m = memeInfoByPath?.get(memePathOf(url))
        hideInfo()
        const card = document.createElement('div')
        card.className = 'mc-meme-info'
        const img = document.createElement('div')
        img.className = 'mc-meme-info-img'
        img.style.backgroundImage = `url("${url}")`
        card.append(img)
        const line = (cls, text) => { if (!text) return; const el = document.createElement('div'); el.className = cls; el.textContent = text; card.append(el) }
        if (m?.tag) line('mc-meme-info-tag', MEME_TAG_ZH[m.tag] ?? m.tag)
        line('mc-meme-info-cap', m?.caption || m?.keywords || '')
        line('mc-meme-info-file', m?.file_name ?? decodeURIComponent(url.split('/').pop() ?? ''))
        const top = document.querySelector('.meme-picker')?.getBoundingClientRect().top ?? window.innerHeight / 2
        card.style.bottom = `${Math.max(8, window.innerHeight - top + 10)}px`
        document.body.append(card)
        infoCard = card
        navigator.vibrate?.(10)
      }
      const onPressDown = (event) => {
        if (!root.hasAttribute(ROOT_ATTR) || event.pointerType === 'mouse') return
        const cell = event.target instanceof Element ? event.target.closest('.meme-picker .mp-cell:not(.mc-meme-add)') : null
        cancelPress()
        if (!cell) return
        // (re)load when missing or when this sticker is new since the last load (just added)
        const url = /url\(["']?(.*?)["']?\)/.exec(cell.style.backgroundImage)?.[1]
        if (!memeInfoByPath || (url && !memeInfoByPath.has(memePathOf(url)))) loadMemeInfo()
        press = { x: event.clientX, y: event.clientY, cell, timer: setTimeout(() => { if (press) { press.shown = true; showInfo(cell) } }, 450) }
      }
      const onPressMove = (event) => {
        if (!press || press.shown) return
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress()
      }
      const onPressUp = (event) => {
        if (press?.shown && event.type === 'pointerup') swallowClick = Date.now()
        cancelPress()
        hideInfo()
      }
      const onPressClick = (event) => {
        if (!swallowClick || Date.now() - swallowClick > 800) return
        swallowClick = 0
        event.preventDefault()
        event.stopPropagation()
      }
      const onContextMenu = (event) => {
        if (root.hasAttribute(ROOT_ATTR) && event.target instanceof Element && event.target.closest('.meme-picker')) event.preventDefault()
      }
      window.addEventListener('pointerdown', onPressDown, true)
      window.addEventListener('pointermove', onPressMove, true)
      window.addEventListener('pointerup', onPressUp, true)
      window.addEventListener('pointercancel', onPressUp, true)
      window.addEventListener('click', onPressClick, true)
      window.addEventListener('contextmenu', onContextMenu, true)
      disposers.push(() => {
        cancelPress()
        hideInfo()
        window.removeEventListener('pointerdown', onPressDown, true)
        window.removeEventListener('pointermove', onPressMove, true)
        window.removeEventListener('pointerup', onPressUp, true)
        window.removeEventListener('pointercancel', onPressUp, true)
        window.removeEventListener('click', onPressClick, true)
        window.removeEventListener('contextmenu', onContextMenu, true)
      })

      // tap a reply bubble to show / hide its turn tail (copy, like, branch, usage, time)
      const onReplyTap = (event) => {
        if (!root.hasAttribute(ROOT_ATTR)) return
        const target = event.target instanceof Element ? event.target : null
        if (!target || target.closest('a, button, input, [role="button"], pre, code')) return
        if (window.getSelection()?.toString()) return
        const item = target.closest('[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]')
        if (!item) return
        const turn = item.getAttribute('data-chat-turn')
        const tail = item.parentElement?.querySelector(`[data-chat-flow-kind="turn-tail"][data-chat-turn="${window.CSS.escape(turn ?? '')}"]`)
        tail?.toggleAttribute('data-mc-show')
      }
      document.addEventListener('click', onReplyTap, true)
      disposers.push(() => document.removeEventListener('click', onReplyTap, true))

      // DOM annotations the CSS needs but the host doesn't expose: time separators in the chat,
      // and a status line under each session in the list. Re-run (debounced) on DOM changes.
      // the sessions service may come up after this plugin; resolve it on each pass
      const getSessions = () => { try { return ctx?.get?.('sessions') } catch { return undefined } }
      const annotate = () => {
        if (!root.hasAttribute(ROOT_ATTR)) return
        let prev
        for (const item of document.querySelectorAll('[data-chat-flow] [data-chat-flow-kind="user"]')) {
          const label = item.querySelector('[data-clock="start"] [class*="_timeStart"]')?.textContent?.trim()
          const at = parseClock(label)
          const show = label && (prev === undefined || at === undefined || at - prev >= 5 * 60_000)
          if (show) { if (item.getAttribute('data-mc-time') !== label) item.setAttribute('data-mc-time', label) }
          else if (item.hasAttribute('data-mc-time')) item.removeAttribute('data-mc-time')
          if (at !== undefined) prev = at
        }
        // centre the title on the screen: nudge by however far the cluster's centre is off
        for (const row of document.querySelectorAll('[data-slot="conversation.session.header"] [class*="_titleRow"]')) {
          const cluster = row.querySelector('[class*="_titleCluster"]')
          if (!cluster) continue
          const r = cluster.getBoundingClientRect()
          if (r.width === 0) continue
          const current = parseFloat(row.style.getPropertyValue('--mc-title-shift')) || 0
          const shift = Math.round(current + window.innerWidth / 2 - (r.left + r.width / 2))
          if (shift !== current) row.style.setProperty('--mc-title-shift', `${shift}px`)
          // and level with the back chevron, which lives in the layout's own top bar
          const back = [...document.querySelectorAll('button[data-sidebar-opener]')].find((b) => b.getBoundingClientRect().width > 0)
          const title = cluster.querySelector('nav[aria-label]') ?? cluster
          if (back) {
            const br = back.getBoundingClientRect()
            const tr = title.getBoundingClientRect()
            const dyNow = parseFloat(row.style.getPropertyValue('--mc-title-dy')) || 0
            const dy = Math.round(dyNow + (br.top + br.height / 2) - (tr.top + tr.height / 2))
            if (Math.abs(dy) < 40 && dy !== dyNow) row.style.setProperty('--mc-title-dy', `${dy}px`)
          }
        }
        const snap = getSessions()?.list?.getSnapshot?.()
        for (const row of document.querySelectorAll('[data-shortcut-modal="sidebar"] [data-row-key^="session:"]')) {
          const id = row.getAttribute('data-row-key').slice('session:'.length)
          const info = snap?.byId?.[id]
          const waiting = (info?.projectionValues?.userQuestions?.active?.length ?? 0) > 0
          const state = waiting ? 'waiting' : info?.running ? 'running' : ''
          const sub = waiting ? T.waiting : info?.running ? T.running : ''
          if (row.getAttribute('data-mc-sub') !== sub) row.setAttribute('data-mc-sub', sub)
          if ((row.getAttribute('data-mc-state') ?? '') !== state) state ? row.setAttribute('data-mc-state', state) : row.removeAttribute('data-mc-state')
        }
      }
      let annotateTimer
      const observer = new MutationObserver(() => {
        if (root.hasAttribute(ROOT_ATTR)) ensureMemeAddCell()
        clearTimeout(annotateTimer)
        annotateTimer = setTimeout(annotate, 150)
      })
      observer.observe(document.body, { childList: true, subtree: true })
      // status changes (running / waiting) don't always touch the DOM: re-check periodically
      const annotateTick = setInterval(annotate, 2000)
      disposers.push(() => {
        observer.disconnect()
        clearTimeout(annotateTimer)
        clearInterval(annotateTick)
      })

      // iOS edge-swipe back. meow-smooth's "back gesture opens the drawer" guard re-pushes a
      // history entry on every popstate; on iOS each swipe then plays the system back
      // animation over a stale page snapshot and lands on the same page again, which reads
      // as a reload. Without extra history entries a home-screen app has nothing to go back
      // to, so the system gesture stays inert and meow-smooth's own edge-swipe (which opens
      // the session list) is what the swipe does. So: switch the guard off on phones.
      let guardTries = 0
      const guardTimer = setInterval(() => {
        if (++guardTries > 50) return clearInterval(guardTimer)
        if (!root.hasAttribute(ROOT_ATTR)) return
        const disposeGuard = window.__meowSmoothBackGuardDispose
        if (typeof disposeGuard === 'function') {
          disposeGuard()
          delete window.__meowSmoothBackGuardDispose
          clearInterval(guardTimer)
        }
      }, 200)
      disposers.push(() => clearInterval(guardTimer))

      // the session list is "home": on a phone, a cold start on the empty new-chat screen
      // opens the list once
      // (the app takes a moment to boot: poll for the drawer frame for up to ~8s)
      let bootTries = 0
      const bootTimer = setInterval(() => {
        const frame = document.querySelector('[data-sidebar-drawer]')
        if (++bootTries > 40 || !root.hasAttribute(ROOT_ATTR)) return clearInterval(bootTimer)
        if (!frame || !document.querySelector('[data-content-phase]')) return
        clearInterval(bootTimer)
        if (!document.querySelector('[data-content-phase="hero"]')) return
        if (frame.getAttribute('data-sidebar-collapsed') !== 'true') return
        const open = [...document.querySelectorAll('button[data-sidebar-opener]')].find((b) => {
          const r = b.getBoundingClientRect()
          return r.width > 0 && r.left >= 0 && r.left < 100
        })
        open?.click()
      }, 200)
      disposers.push(() => clearInterval(bootTimer))

      // typed-text flag for the + / send swap. `input` covers typing; the interval covers
      // changes the host makes itself (clearing after send, restoring a draft on switch)
      const syncTyped = () => {
        const editor = document.querySelector(`${CARD} [data-composer-input]`)
        const typed = !!editor && editor.textContent.trim() !== ''
        if (typed !== root.hasAttribute('data-mc-typed')) root.toggleAttribute('data-mc-typed', typed)
      }
      window.addEventListener('resize', () => annotate())
      document.addEventListener('input', syncTyped, true)
      const typedTimer = setInterval(() => root.hasAttribute(ROOT_ATTR) && syncTyped(), 400)
      disposers.push(() => {
        document.removeEventListener('input', syncTyped, true)
        clearInterval(typedTimer)
        root.removeAttribute('data-mc-typed')
      })

      // phone detection follows the media query live (rotation, split view)
      const mq = window.matchMedia(MQ)
      const sync = () => {
        if (mq.matches) root.setAttribute(ROOT_ATTR, '')
        else {
          root.removeAttribute(ROOT_ATTR)
          closePanel()
        }
      }
      sync()
      mq.addEventListener('change', sync)
      disposers.push(() => {
        mq.removeEventListener('change', sync)
        root.removeAttribute(ROOT_ATTR)
        closePanel()
      })

      window.__dshMobileChatDispose = () => {
        for (const fn of disposers.splice(0)) {
          try {
            fn()
          } catch {}
        }
        delete window.__dshMobileChatDispose
      }
    }

    module.exports = { name, inject, apply }
    return module.exports
  },
})
