WEXLEY SPACE CORPORATION
Version __VERSION__  (built __DATE__)

A 2D rocket-building space programme game. Build rockets, launch them from the planet Brindle,
reach orbit, and explore the Halden system: in a sandbox, or on a budget in career mode.


HOW TO START

  Windows      Unzip the whole folder somewhere, then double-click "Play on Windows.bat".
               A small window opens and the game appears in your web browser.
               Leave the small window open while you play; close it to stop.

               If Windows shows "Windows protected your PC", choose "More info" then
               "Run anyway". The launcher only serves this folder to your own browser;
               it installs nothing and sends nothing anywhere. You can read it: serve.ps1.

  Mac / Linux  Open a terminal in this folder and run:   sh play-mac-linux.sh
               (needs Python 3, which most systems already have)

  Anything     The "game" folder is a plain static website. Any static web server pointed
  else         at it works, for example:   npx serve game

Why a launcher at all? Browsers refuse to run a modern web app straight from a file on disk,
so index.html cannot simply be double-clicked. The launcher serves it locally instead.

Use a recent version of Chrome, Edge or Firefox, on a computer with a keyboard and mouse.


CONTROLS

  W / S        throttle up / down          Z / X   full throttle / cut engines
  A / D        rotate                      T       cycle SAS (hold, prograde, retrograde, node)
  Space        fire the next stage         , .     time warp slower / faster
  M            map                         [ ]     switch to a nearby vessel
  Mouse wheel  zoom                        F5 / F9 quicksave / quickload
  Esc          menu / back

  On the map: drag to pan, click your orbit to plan a burn, drag the handles to shape it.


FIRST FLIGHT

  New to rocketry? Choose "Flight training" on the start screen. A training officer talks
  you through your first trip to orbit, step by step, out loud. (Have the sound on.)
  "Training: coming home" is the second lesson: from orbit back to the ground by parachute.
  Nothing in training is saved, and it does not touch your programme.

  Or on your own:
  1. Choose Career or Sandbox. In Career, sign the first contracts in Mission Control.
  2. Vehicle Assembly opens with a ready-made rocket, "Intern One". Press Launch.
  3. Z for full throttle, Space to light the engine.
  4. After a few kilometres, tip over gently to the left (A) and keep climbing.
  5. When the first stage runs dry, press Space to drop it and light the second.
  6. Watch "Apoapsis" on the left. At about 80 km, cut the engines (X) and coast up.
  7. Near the top, point prograde (T until it says Prograde) and burn until "Periapsis"
     is above 70 km. You are in orbit.
  8. To come home: point retrograde, burn briefly, and press Space for the parachute
     once you are low and slow.


GOOD TO KNOW

  - Your progress is saved in this browser on this computer. Clearing the browser's site
    data deletes it. The hub can export a save to a file and import it again.
  - There is sound. Volume, mute and a reduce-motion option are in the Esc menu in flight.
  - This is an early version. Rough edges are expected; feedback is welcome.
