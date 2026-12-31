<img src="logo.svg" width="72" alt="">

# dongle-eq

A web page that works out the EQ to match your headphones to a Harman target, or to another headphone, and pushes it to a USB dongle.

## Use it

Open **https://chronarion.github.io/dongle-eq/** in Chrome or Edge on a computer.

Or download `dongle-eq.html` and open that instead. It is the same app in one file, and works offline.

1. Plug in the dongle and press **Connect device**. The browser asks you to allow it, and the page works out which one it is.
2. Pick your headphones, then a target. Bass, treble and a preamp limit are yours to set. **Limit preamp to** keeps more volume by holding back the biggest boosts.
   **Fill the treble dip** is off to start with. Most over-ears measure with a narrow dip near 9 or 10 kHz that comes largely from the test rig's ear and sits somewhere else on yours, so filling it blindly can add a peak instead. Turn it on, then drag the dot on the graph, or the two sliders, until it sounds right to you.
3. Click a preset in the list to put it on the dongle.

Each headphone keeps its own list of presets. It starts with Harman 2018, IEF Neutral and Optimum HiFi, each limited to a −6 dB preamp. In-ears start with Harman in-ear 2019 and IEF Neutral, because Optimum HiFi is an over-ear target. **New** copies the one you're on so you can change it. Click between them, and **Flat**, to compare. After changing a setting, press **Push changes**. To look around without writing anything, turn off **Auto-push when changing preset** under the list, and use the push button instead.

**Same volume as the EQ** keeps the preset's preamp while flat, so you compare the sound and not the loudness. Turn it off for completely flat. The Protocol Max plays 5 dB quieter by itself while any band boosts, so Flat leaves one narrow boost at 20 kHz, too high to hear, to hold it there.

Your collection is saved in that browser only. Use Export and Import in the "…" menu to move it.

| Dongle | Bands |
|---|---|
| CrinEar Protocol Micro | 8 |
| CrinEar Protocol Max | 10 |
| FiiO BTR17 (USB mode) | 10 |
| FiiO BTR25 (USB) | 10 |
| Topping DX9 Discrete (USB) | 10 |

The Protocol Max and the DX9 Discrete have been tried on real units. The others have only been tested against simulated dongles and published recordings. The BTR25's EQ comes switched off, so the first push switches it on.

The DX9 Discrete needs [firmware V0.46](https://www.toppingaudio.com/download/dx9-discrete-version-v0-46-firmware-update) or newer and has to be awake. A real one on V0.38 lists its EQs but never sends its settings, so the page tells you to update and writes nothing. It can hold up to 10 EQs and may have fewer. The menu next to the push button lists the ones it has, by name, and its last line adds another. A push changes what's in an EQ but not its name. It also has a fault: after an app asks for its list of EQs, it loads a built-in EQ over yours the next time an app connects or switches EQ. This page works around that by switching to a built-in EQ and back after a push or a check, so you hear the other EQ for about a second. Topping Home doesn't, so your EQ survives its first visit and is lost at the second, unless you check or push here in between. [DX9-DISCRETE.md](DX9-DISCRETE.md) has the details. If its EQ is off, a push switches it on before writing anything. Its EQ works up to 192 kHz PCM, and its preamp stops at −12 dB. Support comes from other people's study of Topping's own web app, and from trials on a real one with V0.46.

The dongle menu, under the headphone, also has:

- **Check what's on it**: reads the EQ on the dongle and draws it as a dotted line on the graph
- **Undo push** and **Restore what was on it first**

Going flat only takes the EQ off. It doesn't touch the dongle's other settings.

The "…" menu has the filters, an EQ file to download, your own photos, and export and import.

## Files

- `dongle-eq.html`: the finished app, built from the files below
- `docs/index.html`: a copy of it, which GitHub Pages serves
- `index.html`: the page
- `eq.js`: works out the filters
- `hid.js`: talks to the dongles
- `DX9-DISCRETE.md`: how the DX9 Discrete loses a saved EQ, and what the page does about it
- `lib.json`, `targets.json`: headphone measurements and target curves
- `pics/`: photos of the headphones and dongles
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
