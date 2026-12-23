# Nexus update: lighter clock, gentler Night Drive start

On the truck: open **Settings**, tap **DOWNLOAD UPDATE**, then **INSTALL**. Your settings are kept.

Nothing looks or works differently. This build only takes load off the box.

## Lighter

- **Clock (also the screensaver):** the watch hands, ring dots and minute line are now moved by the graphics
  chip as finished layers, so the dial is painted once instead of thirty times a second. The soft glows no
  longer use blur effects that had to be recalculated every frame.
- **Night Drive on 2 GB boxes:** it now starts no heavier than it used to run there, and only sharpens up or
  speeds up after it has measured that the box can hold it. (The last build started it higher and let it
  step down, which stuttered for the first half minute.)

## Not yet confirmed

- How much faster this is on the truck's own box. It was checked on a test computer.

## Going back

- The previous build is kept, and the older code can be republished as a new update (Build Nexus workflow,
  `source_ref` = `before-liquid-x-consolidation`). It installs over the top from Settings and keeps your settings.
