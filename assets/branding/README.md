# CLT brand assets

`clt-logo-original.png` is the user-supplied 2172 × 724 logo, copied without modification. The app and Explorer use this full logo. CSS trims surrounding whitespace for display while keeping the original file intact.

`scripts/prepare-brand-assets.mjs` derives the icon artwork from the left symbol only: crop `(x=96, y=165, width=806, height=410)`. This includes all navy curves and colored bars and excludes the separator and text. The production icon uses the actual source pixels, with proportional scaling on a white rounded tile and transparent outer corners.

Run `pnpm brand:build` to regenerate the ignored `generated/` folder. `apps/desktop/scripts/icons.mjs` generates native PNG, ICNS, ICO and macOS menu-bar template assets from the same original source. No download, external service or image library is needed for a source build.
