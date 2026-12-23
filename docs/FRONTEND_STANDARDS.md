# FreshLoop frontend standards

Short reference for UI work in this repo. Sprint A (non-visual polish) established these patterns; visual contrast and emerald primary tweaks are **Sprint B** (pending approval).

## Class names

- Use `cn()` from `lib/utils/cn.ts` for any conditional or combined `className`. Avoid template-literal `className={\`...\`}`.
- Prefer Tailwind v4 canonical sizes: `min-h-11` (44px touch target), not `min-h-[44px]`; `sm:min-h-12` not `sm:min-h-[48px]`.

## Colors

- Add and use design tokens in `app/globals.css` under `@theme`. Do not introduce new hardcoded hex in components.
- **Slate** is the neutral scale for new UI. Existing **zinc** classes are deferred migration (zinc and slate shades differ); do not broaden zinc usage.

## Typography and numbers

- Geist Sans / Geist Mono via CSS variables (`--font-geist-sans`, `--font-geist-mono`).
- Use `tabular-nums` on currency and KPI figures.

## Accessibility

- WCAG AA contrast 4.5:1 for small text (contrast fixes are Sprint B).
- Minimum 44px touch targets (`min-h-11`) on interactive controls.
- Every `input`, `select`, and `textarea` needs an accessible name: wrapping `<label>`, `htmlFor` + `id`, or `aria-label`.
- Keyboard focus: `FOCUS_RING` from `lib/ui/focusRing.ts` (`focus-visible` emerald outline).
- Semantic headings: never nest a heading inside a `<button>`; wrap the button in the heading instead.
- `aria-controls` must reference an element that is mounted (omit when the panel is collapsed).

## Components and copy

- New UI should use primitives: `Button`, `Input`, `Select`, `Card`, `Badge`, `ModalShell`.
- User-facing copy belongs in shared constants/helpers, not duplicated inline in components.

## Deferred (not Sprint A)

- Zinc → slate class migration across the app.
- Remaining files still using template-literal `className`.
- Contrast upgrades (`text-slate-500` / `text-slate-600` / `text-zinc-500`) and emerald button styling (Sprint B).