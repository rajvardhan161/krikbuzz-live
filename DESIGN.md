# Design

The interface was designed with the [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) skill, using the query "live sports score app mobile dark". This file records what it recommended and what was changed.

| Topic | Recommended | Used here |
|---|---|---|
| Style | Vibrant and block-based: flat colour blocks, geometric shapes, high contrast | Yes. Square corners, 4 px gaps between blocks, no shadows or gradients |
| Colour | Team red `#DC2626` with championship gold `#FBBF24` | Yes, and they carry meaning: the score block takes the colour of the team that is batting |
| Page colours | Maroon text on pale pink | No. Neutral grey and near-black, because scorecards are dense and red should mean something |
| Type | Bebas Neue, or Barlow Condensed with Barlow (its closest match for a sports scoreboard) | Barlow Condensed for scores and headings, Barlow for text. Bebas Neue has capitals only |
| Layout | Sidebar, filters and data table | No. That suits office tools. Used its mobile rules instead: a bottom bar with at most five items, each with an icon and a label |
| Motion | Subtle, 200 to 300 ms, on scroll | 150 to 250 ms, and only when something happened: a ball arrives, the innings changes, a button is pressed. No looping animation except while loading |

## Meaning of colours

| Colour | Means |
|---|---|
| Score block | Who is batting: red Mumbai, gold Chennai, blue Delhi, purple Kolkata |
| Gold | A six, your prediction, your place on the leaderboard, an innings summary |
| Blue | A four |
| Black block with a red edge | A wicket |

No meaning depends on colour alone. Every ball also has its letter or number, and a text description for screen readers.

## Rules to keep

- Text contrast is at least 4.5:1 in light and dark. Buttons are at least 44 px in both directions.
- Colours come from the variables at the top of `web/src/styles.css`, and team colours from `web/src/teams.ts`.
- Icons are Lucide, 20 to 22 px, and never the only label unless the button has an `aria-label`.
- Animation stops when the device asks for reduced motion.
