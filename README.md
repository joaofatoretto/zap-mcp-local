<p align="center">🌐 <b>English</b> · <a href="README.pt-BR.md">Português</a></p>

<div align="center">

<img src="docs/assets/banner-en.svg" alt="zap-mcp-local: your WhatsApp Web, run by Claude Code" width="100%">

<br>

[![CI](https://img.shields.io/github/actions/workflow/status/joaofatoretto/zap-mcp-local/ci.yml?branch=main&style=for-the-badge&label=CI&logo=githubactions&logoColor=white)](https://github.com/joaofatoretto/zap-mcp-local/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-25d366?style=for-the-badge)](LICENSE)
[![Status](https://img.shields.io/badge/status-foundation_done-7cf0b0?style=for-the-badge)](#roadmap)
[![Stars](https://img.shields.io/github/stars/joaofatoretto/zap-mcp-local?style=for-the-badge&color=f5c518&logo=github)](https://github.com/joaofatoretto/zap-mcp-local/stargazers)

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-workspace-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![MCP](https://img.shields.io/badge/MCP-stdio-111111?style=flat-square&logo=anthropic&logoColor=white)](https://modelcontextprotocol.io/)
[![Claude Code](https://img.shields.io/badge/Claude_Code-ready-D97757?style=flat-square&logo=claude&logoColor=white)](https://claude.com/claude-code)
[![Vitest](https://img.shields.io/badge/tests-226_passing-6E9F18?style=flat-square&logo=vitest&logoColor=white)](#development)
[![WSL2](https://img.shields.io/badge/WSL2-Windows-0078D4?style=flat-square&logo=linux&logoColor=white)](https://learn.microsoft.com/windows/wsl/)

**A personal WhatsApp assistant that reads the screen and types like you, connected to Claude Code through a local MCP server.**
<br>
No unofficial API, no poking at WhatsApp Web internals, and **nothing is sent without you**: you press Enter, you approve the send in the side panel, or, only for the chats you choose there, you let messages go out without a click.

[How it works](#how-it-works) ·
[Principles](#principles) ·
[Getting started](#getting-started) ·
[Privacy](#privacy) ·
[Roadmap](#roadmap) ·
[Docs](#documentation)

</div>

---

## ✨ What it is

**zap-mcp-local** puts three small pieces together so [Claude Code](https://claude.com/claude-code) can help with your WhatsApp the way an assistant sitting next to you would:

| | Piece | Runs on | What it does |
|:-:|---|---|---|
| 🧩 | **Chrome extension** (MV3) | Windows, in the WhatsApp Web tab | Reads the page DOM and, when allowed, acts like a person (click, scroll, type) |
| 🌉 | **Bridge** | WSL2, on `127.0.0.1` | WebSocket ⇄ HTTP bridge with a token and an origin check |
| 🤖 | **MCP server** | WSL2, over stdio | Exposes the tools to Claude Code |

The goal: read conversations, triage unread chats, suggest replies as a **draft** in the message box, and organize contacts, always with you in control.

> [!NOTE]
> The project's planning docs and code comments are in Portuguese (pt-BR); the code itself is plain TypeScript.

<a id="how-it-works"></a>

## 🧭 How it works

```mermaid
flowchart LR
    CC["🤖 Claude Code"] <-->|stdio| MCP["📦 MCP server<br/>packages/mcp"]
    MCP <-->|"HTTP 127.0.0.1<br/>Bearer token"| BR["🌉 bridge<br/>packages/bridge"]
    BR <-->|"WebSocket /ext<br/>origin + token"| SW["🧩 service worker<br/>MV3 extension"]
    SW <-->|chrome.tabs| CS["📄 content script"]
    CS -->|"reads the DOM<br/>(tested selectors)"| WA["💬 WhatsApp Web"]

    subgraph WSL2["🐧 WSL2"]
      MCP
      BR
    end
    subgraph WIN["🪟 Windows · Chrome"]
      SW
      CS
      WA
    end
```

A typical call, end to end:

```mermaid
sequenceDiagram
    autonumber
    participant C as Claude Code
    participant M as MCP
    participant B as Bridge
    participant E as Extension
    participant W as WhatsApp Web
    C->>M: ping
    M->>B: POST /rpc (Bearer token)
    B->>E: {type:"request", method:"ping"}
    E->>W: content script checks the page
    W-->>E: ready
    E-->>B: {type:"response", ok:true}
    B-->>M: {ok:true, result}
    M-->>C: pong, whatsappReady, round-trip time
```

<a id="principles"></a>

## 🛡️ Principles

<table>
<tr>
<td width="50%" valign="top">

### 👀 Reads the screen, acts like a person
No `window.Store`, webpack, wa-js or unofficial API. The extension only reads the DOM and simulates human actions, **at a human pace**.

### ✋ You decide what goes out
By default, every message needs your click. In the side panel you can give a chat a level: **Always allow** (goes out without a click), **Trust** (without a click only while you have the auto mode on, for up to 4 hours) or **Always ask**. Claude can't change or see the levels. Even then, a message waits for your click when it has (or may have) a Pix key, phone, e-mail or link, starts a new chat, saves a contact, is a reaction, when the chat has unread messages or moved on since Claude read it, when another chat has the same name, or when it hits its own limits (15 messages an hour per chat, 40 in all, 10 in a row without you). Zap recognizes that data in its common forms, and no detector catches every disguise: data written some other way can get through, so release only chats you trust. While Claude listens to or reads chats outside the ones you released, and for 30 minutes after, Trust goes back to asking: a stranger could try to steer it. Each message shows in the panel 12–18 s before it goes out, **Stop everything** holds it until the last moment before Enter, and the panel lists what went out.

Replies become a **draft** in the message box. You are the one who presses Enter. Opening an **unread** chat also needs your permission, because opening it marks it as read; afterwards Zap marks it as unread again through the chat's menu, so you don't lose track of it (unless you ask to leave it read). The same goes for a draft typed into an unread chat, and for a chat that was already open while its row still showed it as unread: the mark comes back at the end, after typing, and the draft stays in the box. WhatsApp's "Mark as unread" only shows the green dot, without the number of unread messages: you keep the signal but lose the count. With the WhatsApp tab in the background, WhatsApp only updates the chat list when the tab comes to the front, so Zap can't confirm the mark right away; it says so (`unconfirmed`) instead of clicking again, and you can check the list once the tab is visible.

</td>
<td width="50%" valign="top">

### 🔒 Local-only bridge
Bridge bound to `127.0.0.1` only, 32-byte token (file mode 600), `Origin` and `Host` checks (against DNS rebinding), constant-time comparison. A **rate limit** keeps actions at a human pace (30 per minute and 900 per hour by default, plus a safety cap inside the extension at twice the bridge maximum). The bridge reserves room for every step of a tool it lets start, so it never cuts one in half, even when two start together; undoing our own changes (cancelling a quote, clearing our draft) is never refused.

### 🧪 Content is untrusted
Message text is treated as possible *prompt injection*: every tool that returns WhatsApp content (chat names, previews, messages, quotes) wraps it in a delimiter the content can't forge, with a warning that requests inside it authorize nothing, and the MCP server's instructions tell Claude the same. It never goes into logs; the local audit log keeps only what was done, never what was said.

</td>
</tr>
</table>

<a id="getting-started"></a>

## 🚀 Getting started

> [!NOTE]
> Today the project ships the **foundation**: the end-to-end bridge, the DOM probe and the tested selector map. The reading tools arrive in [epic 1](#roadmap).

### Requirements

- Windows with **Chrome** and **WSL2** (default NAT mode: Windows reaches WSL at `127.0.0.1`)
- **Node.js 24+** and **pnpm 11** inside WSL
- [Claude Code](https://claude.com/claude-code)

### Install

```bash
git clone https://github.com/joaofatoretto/zap-mcp-local.git
cd zap-mcp-local
pnpm install
pnpm build
```

<details open>
<summary><b>1. Start the bridge</b></summary>

```bash
pnpm bridge            # listens on 127.0.0.1:47821 (change with ZAP_PORT)
ZAP_RATE_PER_MINUTE=20 ZAP_RATE_PER_HOUR=200 pnpm bridge   # optional: rate limit (defaults 30 and 900; 8 to 60 per minute, 8 to 1800 per hour)
curl -s http://127.0.0.1:47821/health
```

On first start the bridge creates the token at `~/.config/zap/token` (mode 600).

After step 3 you no longer need to start it: the MCP server starts it when it isn't running (it keeps running after Claude Code closes) and restarts it when you build a new version, never in the middle of an action. It doesn't restart a bridge you started by hand, it only tells you. `pnpm bridge:status` says what is running, `pnpm bridge:stop` stops it, and `ZAP_BRIDGE_AUTOSTART=off` in the MCP server's environment turns this off.
</details>

<details open>
<summary><b>2. Install the Chrome extension</b></summary>

Zap runs WhatsApp Web in **its own Chrome**: a separate profile (`--user-data-dir` in `%LOCALAPPDATA%\Zap\Chrome`) with nothing but WhatsApp and the Zap extension, started with `--disable-backgrounding-occluded-windows` so a window covered by other windows still counts as visible. Your everyday Chrome is untouched.

```bash
pnpm --filter @zap/extension deploy:win   # copies to %USERPROFILE%\zap-extension
pnpm chrome                               # opens WhatsApp Web in Zap's Chrome (new window)
pnpm chrome -Shortcut                     # optional: "Zap (WhatsApp)" shortcut on the desktop
```

`pnpm chrome` runs `scripts/zap-chrome.ps1` on Windows (you can also run that script there directly). It doesn't open a second tab when WhatsApp already answers the bridge, when it can't be reached but Zap's Chrome is running, or when Zap's Chrome was opened less than 3 min ago (by `open_whatsapp` or another `pnpm chrome`): a second tab takes the session over; `--force` opens it anyway.

Once everything is set up, you rarely need it: when WhatsApp Web isn't open, Claude opens it by itself with the MCP tool `open_whatsapp`, without asking you. The tool runs the same script, never opens a window when WhatsApp may already be open (it checks the bridge first and, when the extension isn't connected, whether Zap's Chrome is running), and waits up to ~1.5 min for WhatsApp Web to load. `pnpm chrome` stays for opening it by hand.

1. In Zap's Chrome, type `chrome://extensions` in the address bar (Chrome won't open `chrome://` pages from the command line), turn on **Developer mode** and use **Load unpacked** on the `zap-extension` folder. Remove other extensions from this profile (Windows may add some to every profile) and keep the Zap extension out of your everyday Chrome: the bridge takes one extension at a time, and a second one keeps taking the connection over.
2. In the extension **options**, paste the token (`cat ~/.config/zap/token`, or `clip.exe < ~/.config/zap/token` to copy it to the Windows clipboard) and click **Save**.
3. Scan the [WhatsApp Web](https://web.whatsapp.com) QR code with your phone (only the first time in this profile).
4. Click the Zap icon in the toolbar to open the **side panel**: connection status, the queue of drafts proposed by Claude (`propose_draft`) and the queue of messages about to go out (approved by you, or from a chat you released).

> [!TIP]
> Every time you reload the extension, reload the WhatsApp tab **afterwards**; otherwise the content script won't answer.

> [!IMPORTANT]
> Keep WhatsApp Web **alone in its window** of Zap's Chrome, **not minimized**, and keep a single WhatsApp tab: a second one takes over the session. A tab that isn't the active one, or a minimized window, gets no animation frames, so WhatsApp Web stops updating the page and Zap reads only the top of the chat list (`stop: hidden`). Covered by other windows is fine in Zap's Chrome (`--disable-backgrounding-occluded-windows`). Never drive Zap's Chrome with Playwright, Claude in Chrome or other debugger-based tools: they attach through the DevTools protocol, which pages can notice; that is why WhatsApp lives in its own profile.
</details>

<details open>
<summary><b>3. Register the MCP server in Claude Code</b></summary>

```bash
cp .mcp.example.json .mcp.json   # then set the absolute path to packages/mcp/dist/index.js
```

Open Claude Code in the project folder and ask: *"run the zap ping"*.

The MCP server keeps what it reads (`list_chats`, `triage_unread`, `read_messages`) in a local SQLite database at `~/.config/zap/zap.db` (mode 600, never in the repository), used by `search_messages`, the labels, the notes and `waiting_for_reply`; set `ZAP_DB_PATH` in the MCP server's environment to an absolute path to move it, or to `off` to turn it off.
</details>

### 🧰 Available MCP tools

| Tool | What it does |
|---|---|
| `ping` | Tests the whole bridge (MCP → bridge → extension → WhatsApp tab) and measures the round trip |
| `bridge_status` | Says whether the bridge is up, the extension is connected and Zap's Chrome has the debugging port open (development only) |
| `open_whatsapp` | Opens WhatsApp Web in Zap's Chrome when it isn't open (Claude calls it by itself, without asking); never when WhatsApp may already be open |
| `dom_probe` | Returns the page **structure** with every piece of text masked, to keep the selectors up to date (development only: set `ZAP_DEV_TOOLS=1` for the MCP server) |
| `list_chats` | Lists chats as the sidebar shows them (name, list position `index`, time, preview, unread count), scrolling at a human pace; never opens a chat. Names and previews come back delimited and marked as untrusted. Parameters: `unread_only`, `limit` |
| `triage_unread` | Unread triage from the sidebar only (never opens a chat): the oldest unread chats first, split into those you owe a reply (`toReply`), those waiting on the other person (`waiting`) and, last, those that look like noise (`likelyNoise`, with the reasons: muted, the WhatsApp account, system events, promotions, automated notices, business names, unsaved numbers with a sales pitch, link only; nothing is filtered out). Chats whose last message is from someone else get a reply hint (`reply`: `precisa`, `provavelmente_nao` or `incerto`, with `replyWhy`). Hints are heuristics from the list only: Claude makes the final call and asks you before reading any unread chat. To find every unread chat, it switches the sidebar's own "Unread" filter on like a person (filtering opens nothing and marks nothing as read), scrolls the filtered list and always switches back to the filter you had ("All"); if the filter is missing or the list does not change, it reads the list without it (the full list when "All" was on; otherwise it says the triage is not complete) and says so. Within a token budget per page (noise and the newest chats are dropped first); when chats are left over, the result has `nextCursor`: ask for "the next 30" with `cursor` and `max_chats: 30`, with no repeats and no gaps even if the list changed in between. Names and previews come back delimited and marked as untrusted. Parameters: `max_chats`, `preview_chars`, `max_chars`, `cursor` |
| `open_chat` | Opens a chat by name (and `index` for chats with the same name) the way a person would: finds the row, pauses, clicks it. Refuses chats with unread messages (`CHAT_UNREAD`) unless `allow_unread`, which Claude only passes when you explicitly allow opening that chat; such a chat is then marked as unread again (`mark_unread`) unless you asked to leave it read (`keep_read`). Parameters: `chat`, `index`, `allow_unread`, `keep_read` |
| `read_messages` | Reads the open chat (or opens `chat` first): author, time, date (always `YYYY-MM-DD`, in your computer's time zone; "TODAY", "YESTERDAY" and weekday separators become real dates), text, whether it is yours, quoted replies, media as a marker (type, duration, file name, poll). Scrolls up the history at a human pace for older messages (`before`), first moving quickly close to the `before` message so each page costs about the same as the first; never scrolls down to new messages without `allow_unread`. If the read left an unread chat as read, it marks it as unread again at the end unless `keep_read`. When the read returns no messages, a note says whether the loaded history only had system notices (counted in `notices`) or WhatsApp Web may simply not have that chat's messages (check on the phone). Message content comes back delimited and marked as untrusted. Parameters: `chat`, `index`, `limit`, `before`, `allow_unread`, `keep_read` |
| `wait_for_message` | With `chat`: waits for the next message in **one** chat you named ("tell me when Ana answers") and wakes Claude as soon as it arrives, with the messages sent in a row gathered: it waits for 8 s of silence, up to 1 min or 20 messages. It only watches the sidebar: no click, no scroll, no chat opened, nothing marked as read, and it doesn't count in the rate limit. Reactions, drafts and your own messages don't wake it. Asking for it also allows Claude to open that chat afterwards to read the answer, even if unread (it is then marked as unread again), and only that chat. In Claude Code the call moves to the background after about 2 min (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, in milliseconds, makes it sooner), so you can keep talking; to stop it, just ask. It always ends: the deadline (`timeout_minutes`, 60 by default, up to 480), or a clear message if WhatsApp, the extension or the bridge goes away. Archived chats and two chats with the same name can't be watched. **To follow** instead ("keep an eye on Ana and Bruno", "tell me about any new message"), `chats` takes up to 10 chats you named and `any` every new message, except groups and chats you muted in WhatsApp (those come only if you name them). Claude is woken at each notice, deals with it and keeps following until you stop it or the time is up; what arrives while it is busy isn't lost. Naming a chat allows Claude to open it, even if unread; `any` **never** does: for the others it only has the sidebar preview, and asks you before opening. Notices that are close together are joined, and there are at most 20 an hour (`max_per_hour`, up to 60), of which one chat alone gets at most half: what is held back is counted and comes with the next one. Previews come back delimited and marked as untrusted. Parameters: `chat`, or `chats` and/or `any`; `timeout_minutes`, `max_per_hour` |
| `mute_notices` | Pauses, **only inside Zap**, the notices of a chat that sends far too much, for up to 8 h; nothing changes in WhatsApp. Claude may do it on its own and must tell you which chat and until when; it ends by itself, and the next notice says how many messages arrived meanwhile. To bring it back sooner or see what is muted, just ask. Kept by the bridge in `~/.config/zap/mutes.json` (mode 600, chat names only, never messages). Parameters: `chat`, `minutes` (0 undoes it; none: list) |
| `mark_unread` | Marks a chat as unread through its menu in the chat list, the way a person would (hovers the row, opens its menu, clicks "Mark as unread"); never opens the chat and never clicks any other menu item. WhatsApp shows only the green dot, without the unread count. With the tab in the background the click can't be confirmed (`confirmed: false`) and is never repeated. If re-marking fails after a read, the answer says so at the top. Parameters: `chat`, `index` |
| `draft_reply` | Opens the chat (like `open_chat`) and types a draft into the message box at a human pace, **without sending it**: you review it and press Enter. Line breaks become line breaks in the box (like Shift+Enter). Never touches a box that already has your text (`DRAFT_EXISTS`) and refuses chats with unread messages unless `allow_unread`. Long texts are typed in bigger chunks to fit in ~20 s. With `quote` (a message id from `read_messages`), the draft becomes a reply to that message: the extension opens the message's menu like a person, clicks "Reply" and checks that the quoted message above the box is the right one before typing (the message must be on screen). Without `quote`, a reply already pending in the box (probably yours) is never touched and nothing is typed (`QUOTE_PENDING`). The result always says whether the draft quotes a message (`quoting`). If the text has a Pix key, phone, e-mail or link that came from **another chat**, Claude is told to warn you, without blocking the draft. If the chat was unread (opened with `allow_unread`, or already open with its row marked unread), it is marked as unread again at the end, after typing, through the row's menu in the list (`remarkedUnread`; `unconfirmed` with the tab in the background), unless you asked to leave it read (`keep_read`). Parameters: `chat`, `index`, `text`, `allow_unread`, `quote`, `keep_read` |
| `propose_draft` | Puts a draft (or a sequence of up to 6 short messages, sent one after the other with a single approval) in the queue of Zap's **side panel** (click the Zap icon in Chrome's toolbar) instead of typing it: nothing is opened, typed or sent. In the panel you **accept** (the same flow as `draft_reply`, at a human pace, under the same rate limit and audit log; you send it yourself), **approve sending** it (one click on "Send", with the whole text and the warnings (blank lines, new chat, new number, caps, and any Pix key, phone, e-mail or link, highlighted with where it came from: a message received in this chat, **in another chat** (the strongest warning, a common scam pattern), in none Zap has read, or not checked) shown on the card itself: it then goes out on its own, one at a time, 6–8 s after approval (you can cancel until it leaves), 30–90 s apart between different chats and 3–8 s apart between consecutive messages to the same chat, at most 50 chats a day (the sending day starts at 8:00 local time) and 10 an hour (counted per chat: more messages to the same chat don't use up another send; with 10 chats in the last hour, a new chat waits for a free slot), only to an existing chat with no unread messages, to a new chat with a saved contact or, after `lookup_number` and your confirmation, to a number that is not in your contacts (at most 3 a sending day, on top of the per-chat caps, where the number is the chat); the queue stops at the first error until you resume it), **edit** or **discard** each one. All sending settings (caps, waits, gaps, deadlines) live in `packages/shared/src/sendconfig.ts`. "Send" is each card's main button (after a click, the Send buttons ignore clicks for 800 ms, against double clicks); "Accept" (put the text in the chat's text box, nothing sent) is the secondary one, after it. Claude can only propose: no tool approves a send. In a chat you released in the panel, the message may go out without your click, after 12–18 s, if no lock holds it (see "You decide what goes out"). One draft per chat (a new one replaces the pending one; if the old one had a failed accept, its warning stays on the card until you dismiss it), up to 20. Accepting never opens a chat with unread messages (a count): read it yourself first. A chat only marked as unread (the green dot, no count) is opened and, like a chat already open whose row is marked unread, marked as unread again at the end, after typing; the panel says how that went. With `new_chat: true` the draft starts a **new chat with a saved contact** you named to Claude (never a phone number, no `index` or `quote`): only when you accept or approve it does Zap look the name up in WhatsApp's "New chat" search, and it goes on only if exactly one saved contact has that name; the card says it is a new chat. With `new_number: true` the draft starts a **new chat with a number that is not in your contacts**, a number you gave Claude yourself (never one taken from WhatsApp content): only after `lookup_number` showed you what WhatsApp displays for it and you confirmed it is the right person; without a recent lookup of that number nothing is queued, only one such chat can be pending at a time, and the card shows the number and the profile again before your click on "Send". With `new_number`, `save_contact` also proposes **saving the number as a contact**, with a name built from what you said (the person's or place's name + what they are to you, like "Fulano de Tal Dentista"), only for someone you deal with regularly (a clinic, a professional, a client, a service provider): the card shows the name, and the contact is saved only when you approve sending, after the message goes out and shows up in the chat (it syncs with your phone's contacts, unless you ask for that contact not to: `sync_contact: false`); "Accept" only types and never saves. When Claude only corrects that draft, your choices stay: the contact to save, the box you unticked, and not syncing. If you change your mind about saving, untick the box or just tell Claude (`save_contact: false`). Parameters: `chat`, `index`, `text`, `quote`, `new_chat`, `new_number`, `save_contact`, `sync_contact` |
| `lookup_number` | Looks up a phone number that is **not in your contacts**, only when you gave Claude the number (international format, with the country code), never one taken from WhatsApp content: opens "New chat" in WhatsApp Web, types the number in the panel's search like a person (never Enter), reads what WhatsApp shows for it (profile name and about line, third-party text, delimited and marked as untrusted) and closes the panel, without opening any chat, typing to anyone or sending anything. Counts in the rate limit, at most 10 lookups a day. Claude shows you the profile as is and waits for your confirmation before any `propose_draft` with `new_number`. Errors: `NUMBER_NOT_FOUND`, `NUMBER_AMBIGUOUS`, `NUMBER_IS_CONTACT` (it is a saved contact: use `new_chat` with its name), `NUMBER_LOOKUP_CAP`. Parameters: `number` |
| `search_messages` | Searches the history Zap has already read with `read_messages`, kept in a local SQLite database on your machine: words in the text or in the transcript of a voice message Zap has already transcribed (ignoring accents and case; transcripts are marked as such and may have errors), contact, chat, date range, sent by you or not. Uses only the local database: never touches WhatsApp or the bridge. Parameters: `text`, `contact`, `chat`, `since`, `until`, `from_me`, `limit` |
| `tag_contact` | Adds or removes labels (friend, family, client, follow-up...) on a contact Zap has already seen, only when you ask. Uses only the local database: nothing changes in WhatsApp. Parameters: `contact`, `add`, `remove` |
| `list_contacts` | Lists the contacts Zap has seen (chat names and group authors) with their labels and note, filtered by label or part of the name, plus how many contacts have each label. Uses only the local database: never touches WhatsApp. Parameters: `tag`, `contact`, `limit` |
| `waiting_for_reply` | Lists the chats whose last known message came from the other person `days` or more days ago, the longest waiting first, from what `list_chats`, `triage_unread` and `read_messages` have already seen (so it misses chats never listed or read, and replies sent since). Uses only the local database: never opens or reads a chat. Parameters: `days`, `tag`, `include_muted`, `limit` |
| `set_contact_note` | Saves one free-text note per contact (what was agreed, for example), in your words and only when you ask; an empty note deletes it. Uses only the local database: nothing changes in WhatsApp. Parameters: `contact`, `note` |
| `quarantine_message` | Hides **one** received message Zap has already read: it disappears from `search_messages`, `waiting_for_reply` and the report, along with its transcript, its preview and the quotes of it, and `read_messages`, `list_chats` and `triage_unread` show it without its content (`hidden`). `draft_reply` and `propose_draft` refuse to quote it; a draft or reaction already in the panel stays there, and Claude is told to ask you to remove it. Claude may do it on its own when a message looks malicious (a scam, orders to the assistant), then tells you and asks what to do. It can be undone, never touches your own messages and is capped at 10 a day. Uses only the local database: nothing changes in WhatsApp. Parameters: `message_id`, `reason` |
| `delete_message` | Erases **one** message from the local database for good, with its copies (the text doesn't stay in the file either); only its id is kept, so it isn't stored again. Takes two steps: the first deletes nothing and shows the message, for you to confirm. Nothing is deleted in WhatsApp. Parameters: `message_id`, `confirm` |
| `restore_message` | Brings a hidden message back as it was, only when you ask; for an erased one, lets the next read store it again. Without an id, lists the hidden messages, without their text. Parameter: `message_id` |

### 📋 Report

`pnpm report` (after `pnpm build`) writes a markdown summary of the chats waiting for your reply (grouped by label), the chats Zap saw for the first time in the period and the notes you saved or changed (what was agreed), using **only the local database**: it never calls the bridge and never opens or reads anything in WhatsApp, so it is incomplete by construction (it says so at the top). Options: `--days N` (period, default 7), `--wait-days N` (default 3), `--include-muted`, `--out FILE`. It goes to stdout by default; `--out` writes a mode 600 file inside `~/.config/zap` (or the path you give) and refuses any path inside a git repository, because the report holds your chat names, previews and notes: never share it. Everything that comes from WhatsApp or from you is printed inside inline code, so a message can't change the report's structure. To run it daily or weekly, see [Report (session 3.3)](docs/arquitetura.md#relatório-sessão-33) (cron in WSL or the Windows Task Scheduler; nothing is scheduled for you).

<a id="privacy"></a>

## 🔐 Privacy

- **Nothing personal in the repository.** `.gitignore` blocks probes, exported chats, the local database, reports, tokens and the local `.mcp.json`.
- **The DOM probe masks everything:** letters become `a`, digits become `9`. Labels only come out in clear outside personal zones (chat list, messages, header, message box), or when they exactly match a fixed UI string ("Conversa fixada", "Entregue"). Media URLs never come out.
- **Test fixtures are made up** and mimic the real WhatsApp Web structure (`packages/extension/test/fixtures`).
- **Logs never include message content.**
- **Draft queue, in memory only.** Drafts proposed to the side panel live in the extension's `chrome.storage.session`: they are never written to disk and disappear when Chrome closes; only the panel shows their text, and they never go into logs. The same goes for approved sends; for the per-chat caps, `chrome.storage.local` keeps only the date, a random local salt and, for each chat that got a message today, a SHA-256 of the salt with the chat name and the time it counted (never the name); the hashes are deleted when the day changes.
- **Audit log, on your machine only.** The bridge writes one line per action to `~/.config/zap/audit.log` (mode 600, rotated at 5 MB into `audit.log.1`): time, tool, method, the chat name, the result code, duration and a few flags (opened, marked unread, verified...). It never holds message text, previews, authors, drafts, quoted content, message ids, error messages or the token. Because it does hold your chat names, it stays outside the repository (`audit.log*` is in `.gitignore`) and should never be shared.

<a id="roadmap"></a>

## 🗺️ Roadmap

| | Epic | Delivers | Status |
|:-:|---|---|:-:|
| 0 | **Foundation** | Secure extension ⇄ bridge ⇄ MCP link, DOM probe and selector map (text, media, albums, polls, groups) | ✅ |
| 1 | **Reading** | `list_chats`, `read_messages` and unread triage, at a human pace | 🔜 |
| 2 | **Drafts with approval** | A suggested reply typed into the message box; you review and send | 📝 |
| 3 | **Organization** | Local database, labels, follow-ups and a report | 📝 |
| 4 | **Approved sending** | A queue of messages you approve one by one, or, for the chats you choose, that go out without a click | 📝 |

The detailed plan (epics → sessions → tasks) lives in [`docs/epics`](docs/epics).

<a id="development"></a>

## 🧑‍💻 Development

```bash
pnpm -r build       # esbuild + tsc
pnpm -r typecheck   # strict TypeScript
pnpm -r test        # vitest (jsdom for the extension)
```

```text
packages/
├── shared/      protocol: types + zod schemas (single source of methods and messages)
├── bridge/      HTTP + WebSocket daemon on 127.0.0.1
├── mcp/         stdio MCP server for Claude Code
└── extension/   Chrome MV3: service worker, content script, probe and selectors
docs/            architecture, DOM map and the plan (epics and sessions)
scripts/         Zap's Chrome launcher (zap-chrome.ps1, pnpm chrome), reachability check from Windows and development tools (dev/)
```

WhatsApp Web selectors live in **a single module** ([`selectors.ts`](packages/extension/src/selectors.ts)), with fallbacks and tests against fixtures. When WhatsApp changes its layout, the step-by-step is in [`docs/dom-map.md`](docs/dom-map.md#quando-o-whatsapp-mudar-o-layout).

<a id="documentation"></a>

## 📚 Documentation

*(in Portuguese)*

- [Architecture and protocol](docs/arquitetura.md)
- [WhatsApp Web DOM map](docs/dom-map.md)
- [Project plan](docs/CLAUDE.md)

## ⚠️ Disclaimer

This is a personal project and is **not affiliated with WhatsApp or Meta**. Automating WhatsApp Web may go against WhatsApp's [Terms of Service](https://www.whatsapp.com/legal/terms-of-service): use it only with your own account, at your own risk. The project is designed to read and prepare drafts; nothing is sent without your approval, given message by message or for a chat you choose.

## 📄 License

[MIT](LICENSE) © 2026 [joaofatoretto](https://github.com/joaofatoretto)

<div align="center">
<sub>Built with TypeScript, patience and <a href="https://claude.com/claude-code">Claude Code</a>.</sub>
</div>
