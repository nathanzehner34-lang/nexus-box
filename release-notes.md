# Nexus update: one exit button, cleaner Party Mode, and a freeze recorder

On the truck: open **Settings**, tap **DOWNLOAD UPDATE**, then **INSTALL**. Your settings are kept.

## One exit button on every screen

Every screen now closes with the same round **X** in the top right corner: Party Mode, Liquid Dreams X,
Hyperspace, Night Drive, Visuals, Live Lyrics and Cinema. The menus (Settings, All Apps, Visuals, Phones,
Environments) have the same button in the corner of the menu. The old ones are gone (the "Exit" pill in
Liquid Dreams X and Hyperspace, "EXIT" in Cinema and Visuals, the small x in Party Mode).

Over the full-screen visuals the X fades away after a few seconds, like the other controls, and comes back the
moment the screen is touched.

## Party Mode: no banner

The bar across the top of Party Mode (NEXUS PARTY, SPOTIFY · PLAYING, MEDIA ACCESS) is removed. In its place is
the same music bar as on the home screen: touch the screen and it drops in at the top with previous, play/pause,
next and the song, then fades away.

## Freezing and the music stopping

What was changed, from reading the code:

- **The music listener is opened once and kept.** Nexus used to open and close its link to the box's sound
  output on every change of screen, sometimes twice. On a small box each of those can be heard as a hiccup.
- **Nexus never opens the microphone for the visuals any more.** If it could not listen to the music it used
  to fall back to the microphone. On a car box that can make the vehicle treat it as a voice call and silence
  the music. Now the visuals just move on their own until the music can be heard.
- **Asking "what is playing" no longer holds the picture still.** The screen asked the box every few seconds
  and waited for the answer. It now gets the last known answer at once.
- **Party Mode asks the box less.** Two of its three "what is playing" checks are gone with the banner.
- **A frozen screen restarts itself.** If the screen stops responding for about fifteen seconds, Nexus rebuilds
  it instead of staying stuck. The music keeps playing through it.

## New: WHAT HAPPENED (in Settings)

The box now writes down what it saw when something goes wrong: a freeze or stall (and on which screen), the
screen being rebuilt, the box running out of memory, the box getting hot, and the music stopping without a
Nexus button being pressed. Each entry has the time, the free memory and the temperature at that moment.

Open **Settings**, tap **WHAT HAPPENED**. Nothing leaves the box.

## Not yet confirmed

- **The real cause of the freezing on the truck.** These changes remove things in Nexus that can cause it, but
  none of them was seen happening on the box itself. If it freezes or the music stops again, WHAT HAPPENED
  will say what the box saw at that moment.
- The new screens were checked on a test computer. The Android side was compiled but not run on a box.

## Going back

- The previous Nexus code is kept (`before-one-exit-button`) and can be republished as a new update.
