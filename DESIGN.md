---
version: alpha
name: "repozitorium.hu"
description: "An established academic repository interface modeled on a university library catalog and SSRN paper pages."
colors:
  primary: "#0B3A5B"
  secondary: "#082C46"
  background: "#FFFFFF"
  on-background: "#1A1A1A"
  surface: "#FFFFFF"
  on-surface: "#1A1A1A"
  on-surface-variant: "#4A4A4A"
  outline: "#C8C8C8"
  error: "#8B1E1E"
  preview: "#3D4A2A"
  preview-surface: "#F4F6F0"
typography:
  headline-lg:
    fontFamily: "system-ui, Segoe UI, Roboto, Helvetica, Arial, sans-serif"
    fontSize: 32px
    fontWeight: 600
    lineHeight: 1.25
  headline-md:
    fontFamily: "system-ui, Segoe UI, Roboto, Helvetica, Arial, sans-serif"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.33
  body-md:
    fontFamily: "system-ui, Segoe UI, Roboto, Helvetica, Arial, sans-serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "system-ui, Segoe UI, Roboto, Helvetica, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.43
  label-lg:
    fontFamily: "system-ui, Segoe UI, Roboto, Helvetica, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.43
rounded:
  none: 0px
  sm: 2px
spacing:
  unit: 8px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 16px
  margin: 24px
motion:
  state-change:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.sm}"
    height: 48px
    padding: 16px
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.sm}"
    height: 48px
    padding: 12px
  preview-banner:
    backgroundColor: "{colors.preview-surface}"
    textColor: "{colors.preview}"
---

## Overview

repozitorium.hu should look like a working academic repository that a faculty library could host: white pages, a compact catalog header, search first, and paper records with a citation sidebar. The main reference is SSRN’s paper listing and abstract page, not a startup landing page.

The interface is quiet and institutional. It is not a marketing site, not a beige editorial magazine, and not a dashboard of boxed cards.

## Colors

- **Library navy** `{colors.primary}` (`#0B3A5B`): links, primary buttons, and the current institutional accent. Never used as a page background.
- **Deep navy** `{colors.secondary}` (`#082C46`): hover state for primary buttons.
- **Paper white** `{colors.background}` (`#FFFFFF`): page background and surfaces.
- **Ink** `{colors.on-background}` (`#1A1A1A`): body text and titles.
- **Catalog gray** `{colors.on-surface-variant}` (`#4A4A4A`): authors, dates, and secondary metadata. Must stay at least 4.5:1 on white.
- **Rule gray** `{colors.outline}` (`#C8C8C8`): hairline dividers and input borders.
- **Preview olive** `{colors.preview}` on `{colors.preview-surface}`: local preview banner only.

## Typography

One family only: the system sans-serif stack. No display serif, no second webfont.

- Page titles use `headline-lg` (32px).
- Section titles use `headline-md` (24px).
- Body text, abstracts, and lists use `body-md` (16px).
- Metadata, hints, and table labels use `body-sm` or `label-lg` (14px).
- The wordmark is 24px, semibold, and stronger than navigation links.
- Sentence case for labels and table headers. Body measure stays at or under 65ch.

## Layout

Search and paper listings come first. There is no marketing hero.

- Content width follows the house grid: 16px margins on compact screens, 24px from 600px, max 1296px including margins.
- Paper listings span the full content width. Dividers run across the listing, while abstracts stay within a readable measure.
- More space sits above a section heading than below it.
- A paper page uses two columns from the expanded breakpoint: abstract and scores in the main column, downloads and citations in the sidebar.
- Forms are grouped in fieldsets. Controls are 48px high.
- Desktop navigation stays on one line. Compact screens use a menu disclosure.

## Elevation & Depth

The system is flat. Hierarchy comes from type, spacing, and 1px rules. No drop shadows, no floating cards, no tinted page canvas.

## Shapes

Corners are square or barely softened (`2px`) on buttons and inputs. Listings have no card frames.

## Motion & Micro-interaction

Only short state changes on hover and focus, 160ms ease-out. Honor `prefers-reduced-motion`. No decorative animation.

## Voice & Content Strategy

- **Tone:** plain, specific, institutional.
- **Capitalization:** sentence case.
- **Terminology:** paper, screening, publication, withdrawal. Do not add slogans.
- **Buttons:** name the action, such as “Search”, “Download this paper”, “Submit for screening”.
- **Copy hygiene:** say a fact once. Do not repeat the same explanation under a heading, a table, and a footer.

## Components

- **Header:** wordmark, primary navigation, language switch.
- **Search:** labeled search field and one search button.
- **Paper row:** title link, authors, short abstract, divider.
- **Paper record:** main column plus citation sidebar.
- **Forms:** fieldsets for paper details, file, and consent.
- **Score table:** four scores with one short note.

## Do's and Don'ts

- **Do** put search and papers first.
- **Do** keep the page white and the accent restrained.
- **Do** separate listings with dividers.
- **Don't** use a beige background, serif slogan, or large hero panel.
- **Don't** wrap every block in a bordered card.
- **Don't** repeat explanatory text.
- **Don't** add decorative badges, eyebrows, or stat strips.
