# Liquid Dreams X (experimental)

A separate, experimental music visualizer for Nexus. The original Liquid Dreams is unchanged and still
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

## Performance

The governor measures real frame pacing and moves ten quality levels (picture resolution, shader detail,
glow, particle count) plus the pacing mode: every screen refresh (60 fps on a 60 Hz screen) or a locked
half rate (30 fps). It backs off after a failed step up, remembers what each world could hold on this
graphics chip, reads Android's heat status (`thermalStatus`, Android 10+), and treats repeated slow-downs
after a steady spell as heat. All GPU memory is released on close.

### What has and has not been measured

- Verified here in software WebGL (headless Chrome): every shader compiles, every world draws a rich
  picture, answers the music, differs from the others; transitions never go black or white; the governor
  logic; clean open / close; the original Liquid Dreams still opens. See `tools/voice-test/liquid-dreams-x.test.js`.
- **Not measured: speed on the real box.** The box's GPU model, driver and screen resolution are not
  recorded anywhere in this repository and the box was not reachable from the build environment.

To measure on the box: open Liquid Dreams X, tap the screen, tap **Speed test**, wait about a minute,
and photograph the numbers (GPU name, resolution, fps and slowest-1% fps per world). **Stats** shows the
same readings live.

## Files

- `app/src/main/assets/liquidx.js`: the engine (renderer, worlds, director, governor, UI).
- `app/src/main/assets/experiences.js`: registers `liquidx` and loads the engine on first use.
- `app/src/main/assets/app.js`, `index.html`: the home tile.
- `app/src/main/java/com/nexus/box/MainActivity.java`: adds the `thermalStatus()` reading.
- `tools/voice-test/liquid-dreams-x.test.js`, `ldx-harness.js`: checks and synthetic songs.
