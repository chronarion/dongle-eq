# dongle-eq

A web page that works out the EQ to match your headphones to a Harman target, or to another headphone, and pushes it to a USB dongle.

## Use it

Download `dongle-eq.html` and open it in Chrome or Edge on a computer. It is one file and nothing needs installing.

1. Plug in the dongle and press **Connect dongle**. The browser asks you to allow it, and the page works out which one it is.
2. Pick your headphones and a target.
3. Press **Push**. The page reads the EQ back to check it, and **Undo push** restores what was there before.

Your collection is saved in that browser only. Use Export and Import to move it.

| Dongle | Bands |
|---|---|
| CrinEar Protocol Micro | 8 |
| CrinEar Protocol Max | 10 |
| FiiO BTR17 (USB mode) | 10 |

**Not yet tried on a real dongle.** The messages match published captures and the tests run against simulated dongles.

## Files

- `dongle-eq.html`: the finished app, built from the files below
- `index.html`: the page
- `eq.js`: works out the filters
- `hid.js`: talks to the dongles
- `lib.json`, `targets.json`: headphone measurements and target curves
- `tools/my-headphones.json`: the headphones a new copy starts with
- `tools/`: build scripts and tests

After changing any of them, rebuild:

    node tools/build_standalone.js

Tests (the last two need Playwright and a folder for screenshots):

    node tools/test.js
    node tools/hid-test.js
    node tools/ui-test.js <folder>
    node tools/standalone-test.js <folder>

## Credits

Measurements and protocol work come from other people. See [CREDITS.md](CREDITS.md). This isn't made or endorsed by CrinEar or FiiO.
