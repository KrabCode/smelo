# smelo.cz

Static site hosted on GitHub Pages at **smelo.cz**. Everything under `docs/` is the web root.

## Project structure

```
docs/
├── index.html, style.css, base.css   # Landing page & shared styles
├── turnaj/                            # Poker tournament display (Firebase-backed)
│   ├── tv/app.js, index.html, style.css       # TV/projector display (read-only, shown to players)
│   ├── tv/admin/app.js, index.html, style.css # Admin console (password-protected)
│   └── assets/fish-config.js                  # Animated fish decorations
├── teorie/                            # Poker theory articles (static HTML pages)
├── text/                              # Shareable text page (URL-based via ?t= param)
├── hand/                              # Flutter web app (hand-related)
├── pre/                               # Flutter web app
├── input/                             # Google Apps Script + web form
├── privacy/                           # Privacy policy
├── chart.js, suits.js                 # Shared JS utilities
└── assets/, reveal.js/                # Shared assets & presentation framework
```

## Flutter sub-projects (`docs/pre/`, `docs/hand/`)

Both directories contain **generated** Flutter web build output. Edits made directly there will be overwritten on the next build. The source repos are siblings of `smelo` in `C:\Users\Krab\Documents\GitHub\`:

| Source repo | Deploys to | `--base-href` |
| --- | --- | --- |
| `poker_flash_cards` | `docs/pre/` | `/pre/` |
| `poker-hand-tracker` | `docs/hand/` | `/hand/` |

### Build & deploy

Run from the Flutter project root, **using PowerShell** (Git Bash mangles the `--base-href` value via MSYS path conversion, silently producing `<base href="/">` and breaking asset loading in production):

```powershell
# 1. Build (replace /<target>/ with /pre/ or /hand/)
flutter build web --release --base-href /<target>/

# 2. Deploy to smelo
Remove-Item -Recurse -Force ..\smelo\docs\<target>\*
Copy-Item -Recurse build\web\* ..\smelo\docs\<target>\

# 3. Commit and push BOTH the Flutter repo AND smelo
```

The `--base-href` flag is **mandatory** — without it, the deployed app will 404 on its own assets at smelo.cz/pre/ and smelo.cz/hand/. Verify with `grep "base href" docs/<target>/index.html` before pushing — the value must be `/pre/` or `/hand/`, not `/`.

### Site-wide changes that affect Flutter pages

Anything that needs to apply to `pre/` and `hand/` (e.g. analytics scripts, meta tags) must be added to the **source** `web/index.html` in the Flutter repo, not to `docs/pre/index.html` or `docs/hand/index.html`. Then rebuild + redeploy.

## Poker tournament system (`docs/turnaj/tv/`)

The main feature. Firebase Realtime Database syncs state between the admin console and TV display.

### Key files
- **`tv/app.js`** (~1250 lines) — TV display: blind timer, seating charts, payout table, winner banner, event feed, fish animations
- **`tv/admin/app.js`** (~1870 lines) — Admin console: all tournament controls, player management, payout config, blind editing, seating, sounds

### Firebase data model
Tournament state lives under a single `tournament/` ref with children: `config`, `state`, `players`, `blindStructure`, `blindOverrides`, `payoutConfig`, `tableLocks`, `eventLog`, `breaks`, `rules`, `notes`, and sound refs.

### Breaks
`breaks` is an explicit list — `[{ afterLevel, duration, label?, message? }]` — edited in the admin's "Přestávky" card. `calculateBlinds()` inserts them into `blindStructure` after the given blind level (never after the last one), copying `label` (small text in the structure table) and `message` (banner shown on the TV during the break) onto the generated break entry, so the texts survive every recalculation. Both `tv/app.js` and `admin/app.js` carry a copy of `getBreaks()` / `makeBreakEntry()` / `calculateBlinds()` — keep them in sync. Tournament profiles save and restore `breaks` alongside `config` and `blindOverrides`.

Legacy data (breaks generated from `config.levelsPerBreak` with `breakMessages`/`breakLabels` keyed by structure index) is migrated to `breaks` once, on the first admin load — see `legacyBreaks()`.

### Template files
Tournament settings can be uploaded from / downloaded to a JSON file in the admin's "Profily turnaje" card. The format is specified in `tournament_templates/SPEC.md`; ready-made templates live next to it. **Read the spec before writing or brainstorming a template.** Parsing, validation and export are in `tv/admin/template.js` — when adding a config field, update `CONFIG_FIELDS` there and the spec.

### Prize pool calculation (appears in multiple places!)
The prize pool formula is: `totalBuys * buyInAmount + addons * addonPrice - organizerFee`

This calculation exists in **6 places** — 3 in `tv/app.js` (payout table, winner banner, knockout feed) and 3 in `admin/app.js` (pool display, payout config render, payout config drag). When modifying the formula, update all 6.

### Config fields (saved to Firebase `tournament/config`)
`startingStack`, `levelDuration`, `maxLevels`, `startTime`, `bonusAmount`, `buyInAmount`, `bountyAmount`, `addonChips`, `addonAmount`, `anteMult`, `organizerFee`

`bountyAmount` is **display only** — it shows in the TV header between buy-in and add-on and must stay out of the prize pool formula and every chip/payout calculation.

### UI language
The TV display is **Czech only** — players read it, so its labels stay Czech.

The admin console is bilingual (Czech / Ukrainian), switched from the "Jazyk" card at the bottom and remembered per device in `localStorage.adminLang`. Strings live in `tv/admin/i18n.js`:

- Static markup uses `data-i18n` / `data-i18n-placeholder` / `data-i18n-title`; `applyI18n()` fills them in.
- JS-rendered markup calls `i18n.t('key')` — namespaced because `t` is already taken by the `TABLES.forEach(t => …)` loops.
- Adding a string means adding the key to **both** `cs` and `uk`. A switch re-runs `applyI18n()`, `populateSoundSelects()`, `buildSectionNav()` and `render()`, which repaints everything.

**Only console chrome is translated.** Content that reaches the TV — `DEFAULT_RULES`, `DEFAULTS.notes`, table names, the waiting message, break labels/messages, player names — stays Czech in both modes, and anything already saved in Firebase is never retranslated.

## Results chart (`docs/chart.js`)

Reads the results CSV from a published Google Sheet. **Assume CSV rows are in chronological order** (oldest → newest); the last row is the most recent session. Existing logic (cutoff slicing, "present in last session" filter override) relies on this.

The leaderboard is `#statsTableDiv table` (rendered by `renderStatsTable()` in `chart.js`; "Kumulativní šmelo" = cumulative winnings). It uses `table-layout: fixed`, so long values wrap instead of overflowing — watch for this on mobile.

## CSS gotchas (`docs/style.css`)

- **Cascade order matters for mobile overrides.** Media-query rules (e.g. `@media (orientation: portrait)`) must appear **after** the base rules they override when specificity is equal — otherwise the later base rule silently wins and the mobile override does nothing. The `#statsTableDiv` mobile font/padding block lives at the *end* of the stats-table section for exactly this reason.

## Location note

This repo lives at `/opt/projects/smelo` (a standalone git repo → `github.com:KrabCode/smelo.git`). It is **not** related to the sibling `/opt/projects/DailyTarotDiscordBot` repo, despite once being nested inside it.
