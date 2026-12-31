# The Topping DX9 Discrete overwrites your EQ

Asking a DX9 Discrete for its list of EQs makes it load a built-in EQ over yours the next time an app connects or switches EQ.

Measured on one real DX9 Discrete with firmware V0.46, in December 2026. The fault seems to be in its firmware, because two ordinary messages are enough to set it off. Nobody here has seen the firmware, so what follows is what it does, not why.

## What you notice

You save an EQ to a slot of your own, EQ6 or later. It plays, and it's still there the first time an app connects. The second time, it's gone:

- the preamp and first bands are those of a built-in EQ, such as Bass 2
- the other bands are switched off

Topping Home does this, and so did this page before it was fixed.

## What happens

1. An app asks for the list of EQs. The DX9 sends it, and is left with a load waiting: the last built-in EQ it had on.
2. Nothing changes yet. The load waits for the next hello, the next switch to another EQ, or a question about whether it's playing (`0x1204`).
3. Then it lands on whichever EQ is on at that moment. If that's one of yours, it's overwritten. A built-in EQ with its original settings comes out the same.

Topping Home says hello and then asks for the list each time it connects. So one visit sets up the load, and the next visit's hello sets it off.

`0x1204` may be the real trigger. A switch asks for it, and the DX9 sends it by itself after every hello. That fits every test here but isn't proven.

It looks like the DX9 failed to save, but the EQ was saved and then overwritten. It's also easy to cause while looking for it, because the list is the only known way to read an EQ back.

## If you use Topping Home

Your EQ survives Topping Home's first visit. Before it connects again, open this page and use **Check what's on it**, or push. Either one clears the waiting load. If the EQ is already gone, push it again.

## What this page does about it

- It switches to a built-in EQ after each list, waits for the load to land there, then switches back. You hear the other EQ for about a second, unless a built-in one was already on.
- It doesn't say hello unless the DX9 won't answer without it. V0.46 answers without.
- It doesn't ask for the list just because the page was opened, once it knows the names of the EQs.

This is `settle()` in `hid.js`. Two details matter:

- The load can arrive twice, about 100 ms apart. Switching back too early lets the second one land on your EQ, so the page waits until the DX9 has gone quiet.
- Going from a built-in EQ straight to yours after a list also loses yours. Switch to the built-in one again first, even though it's already on.

## The messages

| Message | What it does |
|---|---|
| `0x1101` = 2 | hello. With 1 it also sends the list, and with 0 it doesn't |
| `0x1120` = 1 | asks for the list, which comes back as `0x1106`. Reading `0x1106` gets the same list |
| `0x110E` = n | switches EQ, counted from 0, so EQ6 is 5 |
| `0x1206`, then `0x1204`, both read | asked 240 ms after a switch. Without them the DX9 says yes to the switch and does nothing. After a list, `0x1204` sets off the waiting load by itself |
| `0x9E01` = 1, later 0 | sent by the DX9 before and after an EQ it loads by itself |
| `0x9101` to `0x9C04` | the values of the EQ that's on |

**Don't read a `0x9xxx` value by itself.** The DX9 takes that as writing 0 to it, which blanks part of the EQ.

### To see it happen

This overwrites the EQ in EQ6. A switch here means all three switch messages in the table.

1. Switch to EQ2, then to EQ6, and write an EQ.
2. Say hello three times. The EQ is still there.
3. Ask for the list, then say hello once. The DX9 sends `0x9E01` = 1, EQ2's values and `0x9E01` = 0, and EQ6 now holds them.

## What was tried

Each of these started with an EQ saved in EQ6.

| Sent | EQ6 |
|---|---|
| hello three times, no list | kept |
| list, hello | **lost** |
| list, switch to EQ6 | **lost** at once |
| list, switch to EQ2, switch to EQ6, hello twice | kept |
| close, open, list, switch to EQ2, switch to EQ6, four times over | kept |
| with EQ1 on: list, switch to EQ6 | **lost**, to EQ1's values |
| with EQ1 on: list, switch to EQ1, switch to EQ6 | kept |
| `0x9E01` sent around the write, then list, hello | **lost** |
| PEQ off and on, with or without a load waiting | kept |
| list, read `0x1204` | **lost** after about 20 ms |
| list, `0x1120` = 0, then hello or a switch to EQ6 | **lost**, so 0 doesn't cancel the load |
| `0x1120` = 0, hello | kept, but no list came |
| `0x1101` = 1, hello | **lost**. The list came, and left a load waiting |
| `0x1101` = 0, hello twice | kept, but no list came |
| read `0x1106`, hello | **lost**. The list came, and left a load waiting |

So every way found to get the list leaves a load waiting, and nothing found cancels it. It has to land somewhere, so the page picks where.

Then with the fixed page:

| Done | EQ6 |
|---|---|
| a push, two reloads of the page and three checks | kept |
| two visits from Topping Home, with a check after each | kept |

The five built-in EQs were unchanged at the end.

### Another way that works, but isn't used

The load can also be taken on your own EQ and put right straight away: list, read `0x1204`, wait for `0x9E01` = 0 and 200 ms of quiet, then write the EQ again. Three tries out of three, the EQ then survived two hellos. The wrong EQ was on for about 0.6 seconds, which is shorter than switching away and back.

This page doesn't do it, because your EQ really is overwritten for that time. If the page closes or the cable comes out before it's written again, it's lost. Switching to a built-in EQ never puts it at risk.

## Not known

- Whether your own EQ is safe in EQ1 to EQ5. It depends on whether the DX9 loads what's in the slot or the original. The page warns you if something else lands on it during a push.
- Whether a saved EQ survives the power being switched off.
- Whether switching EQ with the DX9's own controls sets off a waiting load too.
- Whether two visits from Topping Home itself, with nothing in between, lose the EQ. The same messages sent by hand do.
- Whether other firmware versions or other Topping models do this.

A real cure has to come from Topping, in the firmware. Until then an app can avoid it by doing what this page does.
