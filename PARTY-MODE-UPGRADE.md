# Party Mode visual upgrade (experimental branch)

Branch `party-mode-visual-upgrade`. Nothing here is on `main` or in a release.

The three visualizers keep their original look as the default, exactly as shipped. Each has a second,
experimental look that is switched on separately, so both can be compared in the same build:

| Visualizer | Experimental look | How it is switched on (for testing) |
|---|---|---|
| Orbs | **Lumen** | `NexusParty.setLook('orb', 'lumen')` |
| Ink Machine | **X** | `NexusParty.setLook('ink', 'x')` |
| Energy Flow | **X** | `NexusParty.setLook('flow', 'x')` |

`'classic'` switches back. The choice is remembered (`nexus.party.orbLook`, `nexus.party.look.ink`,
`nexus.party.look.flow`). There is no button for it yet: that is an integration decision.

## Orbs: Lumen (a redesign of the picture; the simulation is shared)

Formations, the five modes, touch (tap, drag, fling, charge), Bass Cannon, colour presets, backgrounds,
merging and every music response are the original code. Only the drawing is new, all of it on the orb
layer's WebGL context; the 2D canvas stays empty and only receives touches.

- **Hero**: a plasma globe. A bright heart, six filaments that wander to the glass and glow where they
  touch it, haze at two depths, thin-film rim, softbox reflections, rays that flare on the beat. The snare
  makes a filament jump, the kick thickens them all, and a finger held near the globe draws the nearest one.
- **Orbs**: liquid-glass spheres with a glowing heart, a caustic on the side away from the light, a
  reflection of the globe, colour picked up from the neighbour, depth of field.
- **Fusion**: two orbs at a similar depth that come close reach for each other and join with a liquid neck.
- **Ribbons**: each moving orb draws a tapering two-colour ribbon (strongest in Vortex).
- **Lattice**: fine beams per mode, with beads of light running on the kick; a smooth strand through the
  orbs in Wave; lightning in Chaos.
- **Shock rings**: a soft prismatic ring leaves the globe on strong kicks and pushes the dust.
- **Dust and bokeh**: motes with depth that glint on the hi-hats; the nearest are out of focus.
- Bright light is held below full scale, so it stays coloured rather than white.

## Ink Machine: X (the same shader with a few lines added)

Rays of light from the tunnel's core, a second finer set of ribs on near membranes, a mild oil-film
shimmer inside the palette, slightly softer far membranes, far membranes sinking into haze, and a short
liquid wake (each frame also reads the previous one, carried outward by the journey).

## Energy Flow: X (the same shader plus the same kind of memory)

The previous frame is carried along a slow current. Result: silkier strands, but also a hazier field and
repeated copies of the fast sparks. **Assessment: not clearly better than the original; recommended to
keep the original.** It is on the branch only so the comparison can be seen.

## Measured (headless Chrome, software WebGL, 2 CPU cores, 1024x600, 20 s each, same music)

| Visualizer | Look | Frames per second | CPU used per second | JS heap change |
|---|---|---|---|---|
| Orbs | original | 30.0 | 0.96 s | +171 KB |
| Orbs | Lumen | 30.0 | 0.93 s | +328 KB |
| Ink Machine | original | 24.3 | 1.17 s | +79 KB |
| Ink Machine | X | 20.5 | 1.16 s | +5 KB |
| Energy Flow | original | 27.4 | 1.18 s | +58 KB |
| Energy Flow | X | 27.6 | 1.16 s | +6 KB |

Party Mode caps itself at 30 fps on a 2 GB box. In this software renderer Lumen costs the same as the
original Orbs, and Ink X is about 16% slower than the original Ink.

**Not measured: the FXER X3.** Its graphics chip is unknown and was not reachable. Estimate only: Lumen
should be close to the original Orbs (it removes the 2D canvas strokes and adds shader work on the orb
layer); Ink X should cost somewhat more than Ink. Both lower their own resolution automatically when frames
run long (the existing adaptive scale for the backdrop, and the same rule for the Lumen layer).

## Checks

`tools/voice-test/party-looks.test.js`: originals are the default and untouched; each experimental look
starts, draws without washing out, keeps touch and music, switches back, survives twelve switches without
heap growth, and is released on leaving Party Mode. The existing Party Mode tests pass unchanged except
`party-experiences-render`, which fails the same way on `main` in this software renderer.

Previews: `node tools/voice-test/party-preview.js <framesDir> orb|ink|flow new|old` renders frames on a
stepped clock (each frame is exactly 1/30 s of app time), then `ffmpeg` encodes them.
