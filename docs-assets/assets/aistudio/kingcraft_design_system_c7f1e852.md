---
name: "KingCraft — Tournament Sovereign Chess"
description: "A crisp, light-mode editorial and tournament-green design system for an offline-first chess game, tactical tutor, and analysis suite."
---

## Overview

KingCraft is an offline-first sovereign chess game, tactical tutor, and engine analysis suite. The interface balances the calm, focused authority of a tournament chessboard with modern clarity and progressive disclosure.

- **Audience:** Chess learners, club players, and engine-curious developers who want distraction-free play alongside structured study.
- **Design Style:** **Modern Editorial Utility** — generous negative space, crisp hairline borders (`1px`), tonal surface layering (`surface` to `surface-container-lowest`), and a disciplined tournament-forest-green accent reserved for primary actions and active states.

## Colors

The palette anchors on KingCraft's tournament forest green (`#1B5E3A` / `#004526`) paired with warm-neutral alabaster surfaces (`#F8FAF4`) and crisp white cards (`#FFFFFF`). Board square tokens (`board-light`, `board-dark`, `board-highlight`) are mode-agnostic so the chessboard remains immediately legible.

- **Primary (`#004526` / `#1B5E3A`):** Used for primary CTAs, active navigation indicators, and current-ply move highlights.
- **Secondary (`#4B6452`):** Used for subtle tonal badges, secondary controls, and inactive tab accents.
- **Board Tokens:** `board-light` (`#EEEED2`), `board-dark` (`#6F8F72`), and `board-highlight` (`#D4DF70`) preserve classic tournament board contrast.

```yaml
colors:
  board-light: "#EEEED2"
  board-dark: "#6F8F72"
  board-highlight: "#D4DF70"
  light:
    primary: "#004526"
    on-primary: "#FFFFFF"
    primary-container: "#1B5E3A"
    on-primary-container: "#92D5A8"
    secondary: "#4B6452"
    on-secondary: "#FFFFFF"
    secondary-container: "#CBE7D0"
    on-secondary-container: "#1E3526"
    tertiary: "#662731"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#823D47"
    on-tertiary-container: "#FFB2BA"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F8FAF4"
    on-background: "#191C19"
    surface: "#F8FAF4"
    surface-dim: "#D8DBD5"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F2F4EF"
    surface-container: "#ECEFE9"
    surface-container-high: "#E6E9E3"
    surface-container-highest: "#E1E3DE"
    on-surface: "#191C19"
    surface-variant: "#DCE5DB"
    on-surface-variant: "#404942"
    outline: "#707971"
    outline-variant: "#C0C9BF"
    inverse-surface: "#2E312E"
    inverse-on-surface: "#EFF2EC"
    inverse-primary: "#92D5A8"
  dark:
    primary: "#92D5A8"
    on-primary: "#00391E"
    primary-container: "#1B5E3A"
    on-primary-container: "#92D5A8"
    secondary: "#B2CDB7"
    on-secondary: "#1E3526"
    secondary-container: "#344C3B"
    on-secondary-container: "#A1BCA6"
    tertiary: "#FFB2BA"
    on-tertiary: "#571C26"
    tertiary-container: "#823D47"
    on-tertiary-container: "#FFB2BA"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#111411"
    on-background: "#E1E3DE"
    surface: "#111411"
    surface-dim: "#111411"
    surface-bright: "#363A36"
    surface-container-lowest: "#0B0F0C"
    surface-container-low: "#191C19"
    surface-container: "#1D201D"
    surface-container-high: "#272B27"
    surface-container-highest: "#323632"
    on-surface: "#E1E3DE"
    surface-variant: "#404942"
    on-surface-variant: "#C0C9BF"
    outline: "#8A938A"
    outline-variant: "#404942"
    inverse-surface: "#E1E3DE"
    inverse-on-surface: "#2E312E"
    inverse-primary: "#296A45"
```

## Typography

KingCraft uses **Alata** for crisp geometric headings, **Instrument Sans** for highly legible UI controls and body text, and **Source Code Pro** for algebraic move notation, FEN strings, and engine telemetry. Every numeric metric, ply counter, and move list uses `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Alata"
    fontSize: 36px
    fontWeight: 400
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Alata"
    fontSize: 26px
    fontWeight: 400
    lineHeight: 32px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Alata"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Alata"
    fontSize: 22px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: 0px
  title-lg:
    fontFamily: "Instrument Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-md:
    fontFamily: "Source Code Pro"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop uses a **Fixed-Max-Width Grid** (`max-w-7xl`, 1280px) with a 2-column asymmetric split on Play (dominant chessboard column + 360px move/analysis inspector) and generous `24px` gutters. Mobile uses a **Fluid Single-Column** layout (`390px` viewport) with zero horizontal overflow, placing the chessboard immediately above the fold and anchoring primary navigation (`Play`, `Historic`, `Tutor`) in a bottom tab bar.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy relies on **tonal surface stepping** (`surface` `#F8FAF4` background -> `surface-container-lowest` `#FFFFFF` cards) paired with crisp `1px` `outline-variant` (`#C0C9BF`) hairline borders. Heavy drop shadows are avoided; only floating drawers and popovers use subtle ambient elevation.

## Shapes

Clean, architectural corners: `8px` default for buttons and segmented controls, `12px` for cards and the chessboard frame, and `9999px` for status pills and icon-only triggers.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp and understated. Button presses and square selections respond within `100ms`, while drawers and modals decelerate smoothly over `220ms`. Nothing loops decoratively.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, calm, and encouraging — like a sharp club coach. Avoid repetitive technical chrome ("27 workspace files · Zero network calls") in player-facing headers; surface offline status quietly.
- **Capitalisation:** Sentence case for prompts and descriptions; Title Case for navigation items, button labels, and game titles.
- **Actions:** Verb-first labels (`Take Back`, `Show Hint`, `Flip Board`, `New Game`, `Copy PGN`).
- **Numbers:** Always use `tabular-nums` for ply counters (`Ply 4/4`), ratings (`~850`), and algebraic move numbers (`1. e4 e5`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
