# dongle-eq

A web page that works out the EQ to match your headphones to a Harman target, or to another headphone, and pushes it to a USB dongle.

## Use it

Open **https://chronarion.github.io/dongle-eq/** in Chrome or Edge on a computer.

Or download `dongle-eq.html` and open that instead. It is the same app in one file, and works offline.

1. Plug in the dongle and press **Connect dongle**. The browser asks you to allow it, and the page works out which one it is.
2. Pick your headphones and a target.
   **Limit preamp to** keeps more volume by holding back the biggest boosts.
3. Press **Push**. The page reads the EQ back to check it, and **Undo push** restores what was there before.

Your collection is saved in that browser only. Use Export and Import to move it.

| Dongle | Bands |
|---|---|
| CrinEar Protocol Micro | 8 |
| CrinEar Protocol Max | 10 |
| FiiO BTR17 (USB mode) | 10 |

The Protocol Max has been tried on a real unit. The other two have only been tested against simulated dongles and published recordings.

**Check dongle** reads the EQ that's on it and draws it as a dotted line on the graph.

**Reset to flat** takes the EQ off. It doesn't touch the dongle's other settings. **Flat + preamp** does the same but uses the preamp shown on the page, for comparing with and without EQ at a similar volume. On the BTR17 you can put the EQ in one USER slot and this in another. The Protocol Max plays 5 dB quieter by itself while any band boosts, so this leaves one narrow boost at 20 kHz, too high to hear, to hold it there.

## Files

- `dongle-eq.html`: the finished app, built from the files below
- `docs/index.html`: a copy of it, which GitHub Pages serves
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
