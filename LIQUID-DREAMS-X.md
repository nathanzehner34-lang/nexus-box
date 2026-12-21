# Liquid Dreams X

A separate music visualizer for Nexus. The original Liquid Dreams is unchanged and still
opens from its own tile; Liquid Dreams X has its own tile, its own file (`app/src/main/assets/liquidx.js`)
and its own canvas, and is only loaded the first time it is opened.

Everything is generated live on the box's graphics chip. No video files, no network, no paid services.

## Worlds

| World | What it is |
|---|---|
| Mercury | Liquid chrome / molten metal: a flowing surface reflecting a moving studio of coloured light |
| Prism | Iridescent fluid: colour injected by the music and carried by a real swirling current |
| Fractal Deep | A flight through an endless three-dimensional fractal, lit, with glowing seams |
| Plasma Storm | A plasma core, dancing tendrils, and lightning thrown by kicks and snares |
| Nebula Drift | Layered deep-space clouds, dust lanes and a moving star field |
| Hypnos | Folding kaleidoscopic geometry with an endless zoom, stepping with the beat |
| Murmuration | Thousands of light particles morphing between sphere, ring, galaxy, wave and ribbon |

Changing world never cuts: the old world stays in the picture's memory and melts away while the new one
grows through it. Only one world is drawn at a time, so a change costs no more than a normal frame.

## Controls (everything the original Liquid Dreams has)

- Dock: Exit, World (next), Color Shift, Controls. It dims after five seconds and wakes on touch.
- Panel: pick a world, pick a colour (or Auto), Visual Play All and Colour Play All with their intervals,
  Music picks (on/off), Low motion, Shuffle, Clean screen, Stats, Defaults, eight sliders (animation speed,
  movement, colour speed, audio sensitivity, bass response, brightness, fine detail, visual complexity),
  touch effects on/off, saved looks (save, load, delete), Return to Nexus.
- Touch: tap for a colour wave from the finger, press and hold (then drag) for Gravity Point, two fingers
  to shift hue.
- The playing song is shown above the dock, and the Nexus music bar floats over it as usual.
- Settings live under their own keys (`ldx.settings`, `ldx.presets`, `ldx.playAll`). On first use the
  sliders, Low motion and touch switch start from what was tuned in the original, whose own settings and
  saved looks are only read, never changed.

## Drive calm

While the box reports the vehicle moving (GPS speed above 8 km/h) the picture softens by itself: slower,
dimmer, no flashes or lightning bursts, touch effects paused, panel closed. It returns about eight seconds
after stopping. It is not a lock-out. If the box has no GPS speed reading, nothing changes.

## Music

It uses the shared six-band analysis in `visuals.js` (bass to air, kick / snare / hi-hat, tempo, beat clock,
build-ups, drops) and adds:

- a voice / lead-melody estimate (sustained midrange the drums do not explain),
- the song's character from the raw spectrum balance (bass weight, brightness, drive, calm, tempo,
  how regular the kick is), measured against this session's own norms,
- section changes (short-term energy leaving the long-term energy),
- the song itself (title and artist): each song gets its own seed, so the same track leans the same way.

With **Auto** on, the director picks the world and palette that fit the song and changes on drops, section
changes, new songs, or after roughly 70 to 110 seconds, on a bar line. With Auto off it stays put.

## Performance (automatic: nothing to set up, nothing to run)

- **Detects the hardware:** reads the graphics chip's name, the RAM and the screen size when it opens, and
  picks a starting quality from them.
- **Measures while it plays:** every frame's timing feeds a governor that moves ten quality levels (picture
  resolution, shader detail, glow, particle count) and the pacing: every screen refresh (60 fps on a 60 Hz
  screen) or a locked half rate (30 fps). A step up that does not hold is backed off and retried later.
- **Remembers:** what each world could hold on this chip is saved, so later launches start already tuned.
  Worlds not seen yet start from what the others learned. A different chip starts over by itself.
- **Heat and memory:** reads Android's heat status (`thermalStatus`, Android 10+), treats repeated slow-downs
  after a steady spell as heat, and releases all GPU memory on close.

There is no benchmark to run. **Stats** (optional) shows the live readings.

### What has and has not been measured

- Verified in software WebGL (headless Chrome): every shader compiles, every world draws a rich picture,
  answers the music, differs from the others; transitions never go black or white; the automatic start,
  the governor, remembering and heat response; clean open / close; the original Liquid Dreams still opens.
  See `tools/voice-test/liquid-dreams-x.test.js`.
- **Not measured: speed on the real box.** The box's GPU model, driver and screen resolution are not
  recorded in this repository and the box was not reachable from the build environment. The engine finds
  its own operating point there; the resulting frame rate is unknown until it runs on the box.

## Going back

`Build Nexus` (Actions) keeps the APK it replaces as `nexus-build-<number>`, and takes a `source_ref`:
running it with `source_ref` = `before-liquid-dreams-x` rebuilds the older code with a new, higher build
number and publishes it, so the truck installs it over the top from Settings and keeps its settings.

## Files

- `app/src/main/assets/liquidx.js`: the engine (renderer, worlds, director, governor, UI).
- `app/src/main/assets/experiences.js`: registers `liquidx` and loads the engine on first use.
- `app/src/main/assets/app.js`, `index.html`: the home tile.
- `app/src/main/java/com/nexus/box/MainActivity.java`: adds the `thermalStatus()` reading.
- `tools/voice-test/liquid-dreams-x.test.js`, `ldx-harness.js`: checks and synthetic songs.
