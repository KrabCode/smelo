# Tournament template format

A template is a JSON file that sets up a tournament on smelo.cz. Upload it in the admin console: **Profily turnaje → Nahrát šablonu**. **Stáhnout šablonu** saves the current settings in the same format, which is a good starting point for a new template.

When working with Claude outside this repo, paste this file into the chat along with a template.

## Rules

- Plain JSON, UTF-8: no comments, no trailing commas.
- `format` and `version` are required. Everything else is optional, and **anything left out keeps its current value** in the admin. For a template that always gives the same result, fill in every `config` field plus `blinds`, `breaks` and `payouts`.
- A list in the file replaces the whole current list.
- Unknown fields and invalid values reject the whole file; the admin lists what is wrong and changes nothing.
- Players, tables, seating, sounds, the event log and the clock are never touched.
- Texts are shown to players on the TV, so write them in **Czech**.

## Top-level fields

| Field | Type | Meaning |
| --- | --- | --- |
| `format` | `"smelo-tournament"` | Required, exactly this |
| `version` | `1` | Required, exactly this |
| `name` | text | Template name, prefilled as the profile name after upload (max 40 characters) |
| `config` | object | Prices, chips and timing, see below |
| `blinds` | list of `[SB, BB]` | One pair per level, at least 2 levels. The list length is the number of levels |
| `breaks` | list of objects | See below; `[]` = no breaks |
| `payouts` | list of percentages, or `null` | `[50, 30, 20]` pays three places, 1st first. Must add up to 100. `null` = automatic: a quarter of the players get paid |
| `notes` | list of texts | Ticker at the bottom of the TV, at least one |
| `rules` | list of `{ "title", "items" }` | Rules screen on the TV, at least one section; `items` is a list of texts |

The admin's timer **Reset** button returns payouts to automatic, so upload the template after a reset, not before.

## `config`

Whole numbers unless noted.

| Field | Unit | Meaning |
| --- | --- | --- |
| `buyInAmount` | Kč, min. 1 | Price of a buy-in; a re-buy costs the same |
| `startingStack` | chips, min. 1 | Chips per buy-in and per re-buy |
| `bonusAmount` | chips | Extra chips for arriving on time; `0` = none |
| `bountyAmount` | Kč | Bounty per knockout. Display only, not part of the prize pool; `0` = hidden |
| `addonAmount` | Kč | Price of the add-on |
| `addonChips` | chips | Chips for the add-on |
| `organizerFee` | Kč | Total taken out of the prize pool, not per player |
| `levelDuration` | minutes, min. 1 | Length of every level. Individual levels can't have their own length |
| `anteMult` | multiple of BB | `0` = no ante, `1` = ante equal to the BB; decimals allowed |
| `startTime` | `"HH:MM"`, 24h | Estimated start, shown before the tournament begins |
| `waitingMessage` | text | Text shown with the start time |

## `breaks`

| Field | Type | Meaning |
| --- | --- | --- |
| `afterLevel` | whole number | The break follows this level (first level = 1). Must be lower than the number of levels, one break per level |
| `duration` | minutes | |
| `label` | text, optional | Small text in the structure table |
| `message` | text, optional | Banner on the TV during the break |

## Example

See [vychozi.json](vychozi.json). `notes` and `rules` look like this:

```json
"notes": ["Re-buy jen do konce přestávky"],
"rules": [
  { "title": "Sázky", "items": ["Řekni nahlas, co děláš.", "Nesplashuj pot."] }
]
```

## Notes for Claude: designing a template

Ask first, if not known: number of players, expected re-buys and add-ons, start time and desired end time, and buy-in.

**Available chips** (counted 2026-02-26, approximate minimums, about 1,000 chips in the case):

| Value | Color | Count |
| --- | --- | --- |
| 500 | purple | 100 |
| 100 | black | 100 |
| 50 | blue | 100 |
| 25 | green | 100 |
| 5 | red | 200 |
| 1 | grey | not counted, normally unused |

Without the 1s that is about 68,500 in value, the hard limit for chips in play. There is nothing above 500, so keep stacks and blinds small. Aim to use **at most about a quarter of the case (250 chips)** in total, including re-buys and add-ons. Propose a starting stack breakdown and check it against the counts; 14 chips per player works well, for example 1,000 = 1×500, 3×100, 2×50, 3×25, 5×5.

Then check the numbers and show them with the proposal:

- **Chips in play** = buy-ins and re-buys × `startingStack` + on-time bonuses × `bonusAmount` + add-ons × `addonChips`.
- **Starting depth** = `startingStack` / first BB, with and without the bonus.
- **Expected end**: a tournament usually finishes around the level where the chips in play are worth 10–20 BB in total. That level should fall near the desired end time, with a few more levels after it as a reserve.
- **Total length** = levels × `levelDuration` + breaks.
- **Blind growth**: steps of roughly 1.3–1.6× feel smooth; doubling every level gets short-stacked fast.
- **Playable amounts**: every SB, BB and ante must be payable with the chips listed above. Breaks are a good moment to remove the smallest chips.
- **Prize pool** = buy-ins and re-buys × `buyInAmount` + add-ons × `addonAmount` − `organizerFee`.
- **Re-buys** have no setting that closes them. State the deadline in a break `message`, `notes` or `rules`, and make sure all of them agree.

Save finished templates in this folder as `tournament_templates/<name>.json`.
