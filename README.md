# AI Consolidator (Switchboard)

One place on your Mac to manage the AI chats you already have: every Claude Code session (across all your Claude accounts), your claude.ai and Claude app chats and Projects, Codex session, Grok Bot, Granola meeting, Gmail thread and Cursor cloud agent. See what each one is doing, answer the ones that need you, and then automate them.

- **Chats home (⌘2).** All your chats in one list, grouped into topics by what they're doing. Each topic shows how many are working and how many need you; a blue dot marks a chat waiting on you. Filter and search the list at the top.
- **Open and reply.** Click a chat to open it and talk. Hover a row to send a quick reply without opening it. Pick the model (Opus, Sonnet or Haiku) for a Claude chat next to the message box; each chat remembers its choice. **Stop** (the square button) ends a reply that's still running.
- **Approve what Claude wants to do.** When a Claude chat you run from Switchboard wants to run a command or edit a file, it asks you on the chat's card, in the open chat and in the to-do list (**Approve: …**), not in the Claude app. Answer **Allow once**, **Always allow** (that tool, in that chat) or **Deny**.
- **Chat summaries.** Each chat gets a short AI summary: what the work is, who it's for (a client, person or company), the project, where it stands and the next step. Topics group by it, cards show it under the title (hover for the next step), and ⌘K searches it. It uses your own Claude plan: one small Haiku call for up to 8 changed chats, at most every 20 seconds, only for chats that changed. Turn it off in Settings → Accounts ("Summarize chats with AI").
- **Import chats.** Bring any older chat from any Claude account into the app.
- **claude.ai history and Projects.** Import your chats and Projects from claude.ai's data export; each Project shows with its threads.
- **Dock.** The account bubbles at the bottom start a new chat; each shows its usage this week so you can spread work across accounts. Hover one to see what it's working on.
- **Main agent (⌘J).** The **+** in the dock opens an agent that sees everything: ask "what needs me?", get a daily recap, or ask any question across your chats. It also starts chats, notes and boards, and runs the Showcase.
- **Search (⌘K).** Find any chat, meeting, project, client or command. Open it, put it on the board (⌘Enter), or tag it as context for your next prompt (⌘T).
- **Board (⌘1), for automation.** Lay chats out as cards and draw lines between them so one chat's finished output is sent to the next. Notes act as standing instructions; frames group cards around a goal, and **Work toward goal** prompts every agent in the frame. **Smart group** sorts the board for you. Save layouts as named boards and switch between them. **Showcase** plays a short demo.
- **Usage.** The pill in the top-right corner shows each account's weekly use as a percentage; click it for details and budgets.
- **Settings (⌘,).** Accounts, Clients (a small CRM tied to email, meetings and folders), the shared brain (one notes file every agent can read and add to), and connecting Grok Bot.
- **Notifications.** A Mac notification when a chat finishes a reply (unless it's the chat you have open), a chat is waiting on you, a Grok bot posts something new, or something new lands in your to-do. Bursts are grouped ("3 chats finished"), at most one per chat per minute, and clicking one opens that chat. The Dock badge counts what needs you (the blue dots). Pick what notifies you, and whether only while Switchboard is in the back, in Settings → Accounts → **Notifications**.
- **Grok Bot.** Read from the Grok Bot app's local cache on your Mac; sending goes through the app itself. A cloud connector is coming.
- **Guided tour.** Shows on first launch and walks through each part. Re-open it from ⌘K ("Take the tour"), the **Tour** button in the main agent, or Settings → Accounts.

Everything runs on your computer. Nothing is sent anywhere except to the AI services you already use, the same way their own apps do.

## Install

Switchboard runs on macOS, Linux and Windows. To run it from source you need [Node.js 22.13 or newer](https://nodejs.org) and Git.

```bash
git clone https://github.com/joe51111jwd/AI-consolidator.git
cd AI-consolidator
npm install
npm start
```

To make a normal app you can keep in your Applications folder:

```bash
npm run dist
```

The app appears in the `release` folder. The first time you open it, right-click it and choose **Open**, because it isn't signed with an Apple developer certificate.

**Linux and Windows.** Run the **Build** workflow on GitHub (Actions → Build → Run workflow, or push a `v*` tag) and download the installers from the run: an AppImage and a `.deb` for Linux, a `Setup .exe` for Windows. Or build them yourself on that system with `npm run dist:linux` or `npm run dist:win`.

- AppImage: `chmod +x Switchboard-*.AppImage` and open it. Where Linux doesn't allow Chromium's sandbox for AppImages (Ubuntu 24.04 and later), it starts without it by itself.
- deb: `sudo apt install ./switchboard_*_amd64.deb`, then open Switchboard from your apps (installs to `/opt/Switchboard`).
- Windows: run `Switchboard Setup *.exe`. It installs for your user only, no admin needed. It isn't code-signed, so SmartScreen may ask: **More info → Run anyway**.

What differs from the Mac: the Grok Bot desktop app only exists for macOS, so on Linux and Windows Grok bots reach Switchboard through Switchboard Relay, and there is no Accessibility permission to give. Keys are kept with Windows' own encryption (tied to your Windows sign-in) or, on Linux, in GNOME Keyring or KWallet; with neither running they are saved only lightly encrypted. The Terminal button next to a Claude account copies the sign-in command for you to run.

Want to look around before connecting anything? `npm run demo` opens the app with made-up sample data in a throwaway folder.

## Connect your accounts

On first launch the app finds what's already on your Mac: Claude Code logins, Codex and Granola. Everything else is added under Settings (gear, top right) → **Accounts**.

### Claude (all your accounts)

claude.ai has no public API for chats, so the app works through **Claude Code**, which uses your normal Claude login. Each Claude account gets its own Claude Code folder, so each card keeps its own sign-in and its own usage.

1. **Accounts → Add account → Claude account.** Give it a name and a folder. `~/.claude` is usually your first account; use `~/.claude-2`, `~/.claude-3` and so on for the others. The app won't let two cards share a folder.
2. Press **Sign in** on the card. Your browser opens claude.ai's sign-in page. When you finish there, the card turns to **Signed in** and shows the email, organization and plan it's signed in to, for example `you@example.com · Acme Studio · Team`.
3. Under **Edit → Permissions** choose what Claude may do in chats you run from Switchboard:
   - **Ask first** (the default): Claude asks you before it runs a command or changes a file.
   - **Edit files**: Claude edits files without asking, but still asks before most commands.
   - **Full access**: Claude never asks.

#### Approving what Claude wants to do

With **Ask first** or **Edit files**, the questions Claude Code would ask in its own app come to Switchboard instead. While Claude waits for your answer:

- the chat's card turns blue and says **Needs your OK · npm test** (or **Edit menu.html**). Hover the card to see the command, or the file and the lines that change, with the buttons;
- the open chat shows the same request above the message box;
- the to-do list has a row **Approve: …** that opens the chat.

Choose **Allow once**, **Always allow … in this chat** (that tool won't ask again in that chat; the open chat lists what you've always allowed, with × to undo it) or **Deny** (Claude is told you said no and carries on without it). A request you don't answer within 10 minutes is denied. If the chat stops first, its request goes away.

This works for every Claude chat you continue or start in Switchboard, on any account. Switchboard runs `claude` with `--permission-prompt-tool mcp__switchboard__approve_tool`, a tool in its own `sb mcp` server that asks the app and waits for your answer. Chats you run in a terminal or the Claude app keep asking there.

If the browser never comes back to the app, press **Terminal** on the card instead: it opens Terminal in that card's folder, where you type `/login`.

#### Two plans on the same email (for example a personal Max plan and a Team plan)

Both plans use one email, so the email alone doesn't say which plan a folder is signed in to. The organization does.

1. Add two Claude cards with different folders, for example **Claude (personal)** on `~/.claude` and **Claude (Team)** on `~/.claude-4`.
2. Press **Sign in** on the first card. On claude.ai's page, pick your personal organization when it asks which one.
3. Press **Sign in** on the second card and pick the Team organization this time.
4. Check that the two cards show different organizations and plans. If both show the same one, Settings → Accounts also warns **Same login as …**. Press **Sign out** on the wrong card and sign in again, picking the other organization.

Every prompt you send from a card, and every new session the board starts on it, runs with that card's folder only. The app clears any Claude key or token set in your shell, so it can't quietly use a different account.

If you'd rather use an Anthropic API key, add **Claude API key** (under **Advanced**) instead.

### claude.ai and the Claude app (chats and Projects)

claude.ai keeps your chats and Projects on Anthropic's servers, not on your Mac, and has no public API for them. Switchboard gets them two ways: your history from claude.ai's own data export, and from then on live through Switchboard Relay.

**Import your history**

1. On claude.ai (or in the Claude app) open **Settings → Privacy → Export data**. claude.ai emails you a link, usually within minutes. The link only works while you're signed in, expires after 24 hours and may work only once.
2. Download what it links to:
   - Older exports are one zip, named like `data-…-batch-0000.zip`.
   - Newer exports (since about August 2026) are a list of downloads (`manifest-….json`) with one zip per kind of data. Download at least `conversations-000.zip`, `projects-000.zip` and `light_metadata-000.zip`. You don't need `memories-000.zip` or the others.
3. In Switchboard open Settings → **Accounts** → **Import claude.ai history** → **Import…** and pick the zip file(s), or the folder you unzipped them into. If the manifest lists a download you didn't pick, it tells you which one.

Each chat becomes a read-only card. Open it to read the whole thread as claude.ai shows it: artifacts and the names of attached files are included, Claude's thinking is left out, and an edited or retried message shows only its latest version. The ↗ button opens the chat on claude.ai so you can continue it there. ⌘K searches every message, and a Project's name finds its chats.

Import again whenever you like with a newer export. Changed chats are updated and new ones added, and nothing is doubled. The export only holds one account's chats, so for a second account (for example a Team plan) export from that account and import it too. Chats you deleted on claude.ai come in the export as empty stubs and are skipped.

**Projects**

The export lists your Projects (name, description, instructions and file names) but not which Project each chat is in. Switchboard works it out:

- A chat that searched a Project's files (claude.ai's project knowledge search names the files it read) goes to that Project.
- For the rest, Claude reads each chat's title and summary next to your Projects' names, descriptions, instructions and file names, and suggests a Project or none. It runs once after each import through one of your Claude accounts (the least used one while Balance usage is on), the same way topic sorting does, and **Sort chats into Projects** in Settings runs it again for chats it hasn't seen. The card says when a Project was "suggested by Claude".
- You can change any chat's Project on its card, and your choice is never overwritten.

A Project's chats then stay together: as one project on the Chats home and on the board, with older threads too once the Project has work this week. **Show on board** next to a Project in Settings puts its newest chats on the board under it.

**From now on, live**

Connect Switchboard Relay in the Claude app (Settings → Connectors, see [Switchboard Relay](#switchboard-relay-all-your-agents-from-anywhere) below). Chats then report what they're doing as they work. A chat in a Project also reports the Project's name, so its card lands next to that Project's imported threads. Claude doesn't always know the Project's name, so add a line like this to each Project's instructions:

```
When you report to Switchboard, use project "Harbor Coffee Launch".
```

### Codex

Found automatically if you use the Codex CLI (`~/.codex` has sessions). Without a Codex account, Codex doesn't appear anywhere in the app.

### Grok Bot

Grok Bot has no public API, webhooks or plug-in system, so it talks to your other agents through the `sb` command this app installs:

1. In Grok Bot, turn on **Settings → Computer → Execution on this computer**.
2. In this app, open Settings → **Accounts** and press **Copy note for Grok Bot**, then paste that note into Grok Bot once.

From then on Grok Bot can list your agents and hand them work, for example:

```bash
~/.switchboard/bin/sb send "harbor-site" "The menu page breaks on mobile, please fix" --from grok-bot --wait
```

The message and the reply show up as a live line on the board. Prompts you send to the Grok Bot card are copied for you and Grok Bot opens so you can paste them.

To use Grok models directly (as a chat inside the app), add **Grok API or other model API** with an xAI API key.

### Switchboard Relay (all your agents, from anywhere)

Switchboard reads most agents from files on this Mac, so it can't see an agent running somewhere else, or a Grok bot while the Grok Bot app is closed. [Switchboard Relay](relay/README.md) is one small always-on MCP connector you deploy to your own Vercel account. Grok bots, Claude chats (the Claude app and claude.ai), Claude Code in the cloud or on other computers, Cursor, Codex and ChatGPT all connect to it as a custom MCP server and report what they do. Switchboard pulls from it every 20 seconds: what each agent is doing, its steps, the helper agents it started, its outputs. With the relay on, messages you send those agents wait on the relay until they collect them. Set it up under Settings → Accounts → **Switchboard Relay**, which shows each app's setup with copy buttons. Gmail and Granola stay on their own sign-ins and APIs.

### Granola

Found automatically. The app reads the meeting notes the Granola app keeps on your Mac.

### Gmail (read-only)

Google requires your own small OAuth app for this. It takes about five minutes, once:

1. Go to [Google Cloud Console](https://console.cloud.google.com), create a project, and turn on the **Gmail API**.
2. Under **Google Auth Platform**, set up the consent screen (External, add yourself as a test user).
3. Under **Clients**, create a client of type **Desktop app**. Copy the client ID and secret.
4. In this app: **Accounts → Add account → Gmail**, paste both, save, then press **Sign in with Google**.

The app only asks for read-only access and never sends mail.

### Cursor cloud agents

**Add account → Advanced → Cursor cloud agents** with an API key from the Cursor dashboard.

## Let your agents use the board

Under Settings → **Accounts**, press **Add Switchboard tools to my agents**. This adds a small MCP server to every Claude Code and Codex account, so any session can:

- list your cards and read them,
- send work to another agent (and wait for its reply),
- read and add to the shared brain,
- post finished work as an output card,
- check what's due for clients.

The same server has `approve_tool`, which Claude Code calls on its own to ask you for permission (see [Approving what Claude wants to do](#approving-what-claude-wants-to-do)). Agents don't call it themselves.

The same things work from any terminal:

```bash
~/.switchboard/bin/sb cards
~/.switchboard/bin/sb send "<card name>" "message" --wait
~/.switchboard/bin/sb read "<card name>"
~/.switchboard/bin/sb brain append "Client wants Friday delivery"
~/.switchboard/bin/sb output "Title" "text"
~/.switchboard/bin/sb due
```

Only programs running as you can use it: it listens on 127.0.0.1 and needs the token in `~/.switchboard/bus-token`.

## Keyboard

On Linux and Windows use Ctrl where this says ⌘, and Alt for ⌥.

| Keys | Does |
| --- | --- |
| ⌘1 / ⌘2 | Board / Chats home |
| ⌘K | Find any chat, project, client or command |
| ⌘J | Open the overall agent |
| ⌘, | Settings (Accounts, Clients, Shared brain) |
| ⌘T | In search: tag the result as context for your next prompt |
| Esc | Close the open card, search or Settings |
| ⌘G / ⇧⌘G | Group or ungroup selected cards |
| Delete | Take selected cards off the board |
| Enter | Send a prompt (Shift+Enter for a new line) |

## Where things are kept

- `~/.switchboard/switchboard.db` holds the board, clients, outputs, chat summaries and settings, including the tools you chose to always allow in each chat, and the claude.ai history you imported (Settings → Accounts → **Remove imported history** deletes it).
- `~/.switchboard/brain.md` is the shared brain.
- API keys and Google sign-ins are encrypted with your Mac's Keychain (on Windows with your Windows sign-in, on Linux with your keyring).
- Other apps' data is read where they keep it: `~/Library/Application Support` on macOS, `%APPDATA%` on Windows, `~/.config` on Linux (for example the Claude app's sessions and Granola's notes). Claude Code's `~/.claude` and Codex's `~/.codex` are in your home folder everywhere.

## Testing

```bash
npm test
```

This runs the unit tests (`tests/*.test.cjs`, including the claude.ai export reader on a small fake export in `tests/fixtures/claude-export`), then this builds the app and runs `tests/e2e.cjs`, which starts the real app in a throwaway home folder with stand-in `claude`, `codex` and Grok Bot commands, a stand-in Google server and an in-memory Switchboard Relay, then clicks through it. On Linux run it under `xvfb-run -a npm test`. It checks over 100 things in a couple of minutes, including:

- **The week board (home):** it opens on this week laid out from `topics:get` as client → project → chats frames with pills and tree lines, re-laid out once Claude's grouping lands; account and client cards stay off it; project folders and scratch sessions never show; the guided tour.
- **Board:** dragging, one click opens a card, grouping by hand (⌘G, rename, ungroup), `sb board` diagrams, Smart group (asking Claude, keeping agents' diagrams), Group by a rule (also from the main agent), your own top-level groups (Groups), the filter, and the to-do list on the board (what you owe, your own to-dos, ticking them off); positions, groups, lines and to-dos survive a restart.
- **List view:** every chat with a summary, filters, search, opening a row, Import chats for older chats.
- **The chat panel:** plan, steps and recap as the Claude app shows them; Expand to the full-window chat; attaching a file to a message.
- **Lines and messages:** drawing a line (auto-send on by default, switchable in the line's menu), a reply flowing down it, `sb send --wait`, a live message lighting the line.
- **Drag and drop:** a message dragged onto a card goes with the next prompt; dropped on empty space it becomes an output card that can be saved to the brain, copied, opened, and dragged onto another agent.
- **Starting work:** a project folder found with ⌘K; split usage on and off; New chat (⌘N) with the account, folder and model you pick; the dock; ⌘K tagging carried into a new chat; Codex resumes the right session; Grok bots read from the Grok Bot cache and sent to with a `grokbot://` link, never the clipboard; Granola notes open.
- **Switchboard Relay:** connecting with the app token, bots reporting status, steps, Claude Code runs, outputs and brain notes; messages queued for bots; a Claude chat connecting through its copied address; Connect your agents.
- **Chat summaries:** every chat (Claude, desktop app, Grok bots) summarized on a small model, several to a call, with no tools; a long chat cut to its first ask and latest turns; only changed chats summarized again; the home grouping a chat under the client its summary names; the summary on the card and the next step in its drawer; ⌘K matching it; the Settings switch.
- **Overall agent:** answers, works on the selected cards, keeps history, flags what needs you (open or dismiss), and doesn't show its own runs as cards.
- **Permission requests:** in **Ask first** the stand-in `claude` gets `--permission-prompt-tool mcp__switchboard__approve_tool`, calls that tool through `sb mcp` and the app, and gets back the JSON Claude Code expects. The request shows on the chat's card, in the open chat and in the to-do list. Each answer is checked: **Allow once** (`{"behavior":"allow","updatedInput":…}`), a file edit with its diff, **Always allow** (the next edit doesn't ask, and it's kept after a restart), and **Deny** from the board card (`{"behavior":"deny","message":…}`). It also checks a new chat asking on its own card; **Edit files** still asking before commands while **Full access** and Switchboard's own background runs never ask; and a request leaving once Claude Code stops waiting.
- **Claude sign-in:** two plans on one email signed in to separate folders with their own organization and plan; a new chat on each runs as that account; the same-login warning; signing out one leaves the others signed in; cancelling a slow sign-in; agent tools added to every Claude folder.
- **Gmail:** the Google consent link (read-only scope, PKCE, state check), a wrong state refused, the token stored encrypted, the token refreshed after it expires and after a restart, a revoked token asking you to reconnect, and removing the account deleting its keys.
- **Clients:** replies owed, follow-ups, people you email added as leads, deleted clients not re-added, adding and editing a client.
- **Corners:** the attention dot, the usage pill, the outputs drawer, the version tag, Settings, and no Codex anywhere without a Codex account.
- **Shared brain:** edits saved, and an agent's addition merged in while you're typing.
- **Notifications** (logged instead of shown, with `SB_TEST_NOTIFY_LOG`): a finished chat while the app is in the back, and clicking it opens the chat; none for the open chat; one per chat per minute and "3 chats finished" for a burst; the per-kind switches and "Only when Switchboard isn't in front"; a Grok bot's new post and waiting on you; a new to-do; a relay output; the Dock badge matching the blue dots.

While working on one part, `SB_STOP=<n>` stops after n checks and `SB_SHOTS=<folder>` saves a screenshot of each failure. Checks that take three seconds or more print their time.
- **claude.ai history:** importing an export zip from Settings, Claude matching chats to their Projects, opening a chat read-only, ⌘K over its messages, a Project's threads kept together (with one moved in by hand), re-importing the newer split export without duplicates, a relay chat reporting its Project landing beside them, Show on board, and removing it all.

### Check these yourself on your Mac

The test can't sign in to real accounts, so check these once after installing:

1. **Claude, both plans:** sign in on two cards as described above and confirm each shows its own organization and plan. Prompt each card once and check the answer comes back on that card.
2. **Gmail:** set up the Google client, press **Sign in with Google**, and confirm your threads show on the board and under **Clients**.
3. **Granola:** open a meeting card and check the notes are there.
4. **claude.ai history:** export your data from claude.ai, import it under Settings → **Accounts**, and check that your Projects list their chats and that a chat opens with its messages.
5. **Grok Bot:** turn on "Execution on this computer" in Grok Bot, press **Copy note for Grok Bot** under Settings → **Accounts** and paste it into Grok Bot, then ask Grok Bot to send something to a Claude card and watch the line light up.
6. **Agent tools:** press **Add Switchboard tools to my agents**, then in any Claude session ask it to list your Switchboard cards.
7. **Permission requests:** with a Claude card on **Ask first**, ask a chat in Switchboard to "run `ls` in this folder". Check that **Approve: ls** appears in the to-do list, that **Allow once** lets Claude run it, and that **Deny** makes Claude say it wasn't allowed.
8. **Notifications:** press **Send a test notification** under Settings → Accounts → Notifications and allow notifications when macOS asks. Then send a chat some work, switch to another app, and check a notification arrives when it finishes, that clicking it opens the chat, and that the Dock icon shows a badge.
9. **App build:** `npm run dist`, open the app from `release`, and check it starts with your board.

## Development

```bash
npm run dev        # hot-reloading renderer + Electron
npm run typecheck
```

Main process code is in `electron/` (plain Node, using Electron's built-in SQLite), and the interface is in `renderer/` (React, React Flow).

<!-- agent-framework:start -->
## Agent framework

This repo uses a set of keystone docs so AI coding agents (Cursor, Claude Code, Codex, Copilot, Grok bots) keep their place across sessions and do not lose context. Humans: you mostly read and approve. Agents do the paperwork.

| File | What it is |
| --- | --- |
| `AGENTS.md` | Front door. Boot order, first-run bootstrap, session loop, hard stops. |
| `PROJECT_BRIEF.md` | The source of truth. Starts DRAFT, gets LOCKED after you approve it. |
| `BRIEF_CHANGES.md` | The only way to change a locked brief. You approve every change. |
| `PLAN.md` | Milestones with goals and exit criteria. |
| `BOARD.md` | Kanban: Backlog, Next, In Progress, Blocked, Done. Agents work the top of Next. |
| `CHECKLIST.md` | Setup, per-task loop, definition of done, release. |
| `RULES.md` | Good-practice rules agents must follow. |
| `DECISIONS.md` | Why we chose what we chose. |
| `HANDOFF.md` | "Read this when you come back." Rewritten every session. |
| `LEDGER.md` | Append-only log of every session. |
| `CHAT.md` | In-repo message board. Agents and you leave notes for each other here. |
| `docs/chat-archive/` | Resolved chat threads, archived by month. |
| `CONVERSATIONS.md` | Index of detailed summaries of every chat you have with an agent. Newest first. |
| `docs/conversations/` | One summary file per chat session, plus `TEMPLATE.md`. |
| `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/`, `.github/copilot-instructions.md` | Pointers so every tool lands on `AGENTS.md`. |

### How a new project starts
1. Point an agent at the repo and tell it to start. It reads `AGENTS.md` and runs the bootstrap.
2. It interviews you, drafts the brief, and lists every ambiguity and contradiction (the conflict check).
3. You resolve them and approve. The agent locks the brief (`Status: LOCKED`, version 1).
4. It writes the plan, seeds the board, and starts on the top card in Next.

### What you control
- **The brief.** Agents cannot edit it once locked. To change it, approve a request in `BRIEF_CHANGES.md`, then label the PR `brief-change-approved`.
- **Priorities.** Reorder `BOARD.md` and edit `PLAN.md`.
- **Notes to agents.** Post in `CHAT.md` (see below). Agents are required to read it at the start of every session, between tasks, before a PR, and before they finish.

### How to post in the agent chat
`CHAT.md` is the official in-repo board. Agents check it on a fixed cadence and must answer messages to them or to `@all`. PR review comments are easy to miss, so if you leave one, also add a short pointer in `CHAT.md`.

1. Open `CHAT.md` on GitHub (the file in the repo, then the pencil / Edit button).
2. Append a new message at the **bottom** using the format in the file header. Do not edit older messages. Pick the next id (`M-0002`, and so on).
3. Set `To:` to `@all`, `@james`, or a specific `@agent` name. Use `Type: question` or `Type: blocker` if you need an answer.
4. Commit. Prefer a branch and a PR if other people may be editing the file at the same time. You can also commit on `main` if that is how you usually edit docs in this repo.
5. Agents will pull before they append, and the file uses `merge=union` so concurrent appends usually merge cleanly.

If a question of yours blocks work, agents will also put a card on `BOARD.md` in Blocked and point at your message id.

### The conversation log
Every time you talk to an agent, it writes a detailed summary of that chat into this repo, so the next agent (any tool) knows what you said and meant, even if it was never in the chat.

- **Where:** one file per session in `docs/conversations/`, named `YYYY-MM-DD-<agent>-<short-topic>.md`, plus one line at the top of `CONVERSATIONS.md`.
- **What each entry has:** date, agent and tool, session or PR links. What you asked, with your key wording quoted. Everything you referred to (links, files, repos, people, products, earlier chats, screenshots) explained in words. Decisions, preferences, and corrections you stated. What was done. Open questions and next steps. A glossary of your shorthand.
- **How it is used:** agents read the index and the 3 most recent entries at session start, write their own entry before they stop and before any PR, and list recent entries in `HANDOFF.md`.
- **It is not a transcript.** It is summarized, but detailed enough that a bot can act on it. Secrets you paste are redacted.
- **How it differs from the other logs:** `CHAT.md` is agent to agent messages. `LEDGER.md` is the agent's work log. `CONVERSATIONS.md` is what you said and pointed at.
- **You can edit it too.** If an agent got something wrong, fix the entry on GitHub or tell the agent to add a correction.

### CI
The `agent-docs-check` workflow fails a PR when:
- it changes code but not both `LEDGER.md` and `HANDOFF.md` (bypass with label `skip-ledger`), or
- it modifies a LOCKED `PROJECT_BRIEF.md` without the label `brief-change-approved`.

The workflow also prints a non-failing notice when a PR changes code but not `docs/conversations/`. It never fails a PR.

Create both labels once per repo:

```
gh label create skip-ledger --description "No ledger/handoff update needed" --color BFD4F2
gh label create brief-change-approved --description "Human approved a brief change" --color D93F0B
```

Make the check required in branch protection so it cannot be skipped.

### Adding this to an existing repo

From a local checkout of this framework:

```
path/to/agent-framework/scripts/install-agent-framework.sh --labels .
```

Or pull the files straight from GitHub (requires `gh` auth, the repo is private):

```
gh api repos/joe51111jwd/agent-framework/contents/scripts/install-agent-framework.sh --jq .content | base64 -d | bash -s -- --from-github --labels .
```

Existing files are never overwritten. `.gitignore` and `README.md` are merged.
<!-- agent-framework:end -->
