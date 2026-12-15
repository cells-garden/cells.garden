# iOS snow test

A test for one question: does the snow keep falling in a widget on a real Home Screen?

A widget is drawn once and then left alone. Timer text is the exception: iOS keeps it
counting by itself. The fonts here turn that text into pictures. The two seconds digits
join into one glyph, and that glyph is a frame of snow. No private API.

This folder is a throwaway test on its own branch. Nothing in the web app, the extension
or the Obsidian plugin uses it. The garden is a placeholder still; a real widget would
draw the original artwork.

## Get the build

Every push to `ios-snow-test` runs the "Build the iOS snow test" workflow. Its run page
holds two downloads:

- `GardenSnowTest-unsigned-ipa-…`: the app with its widget, not signed.
- `simulator-pictures-…`: a UI test adds the widget to a simulator's Home Screen; screenshots
  and a short video of that, plus ten screenshots of the app.

Each comes once per macOS image the workflow ran on. Either copy will do.

Install the `.ipa` with a sideloading tool and your own Apple ID; the tool signs it.
Then open the app once and add the Garden snow widget, small or medium.

With Xcode on a Mac instead: `brew install xcodegen`, `xcodegen generate` in this folder,
open the project, pick your team for both targets and run.

## What to report

| You see | It means |
| --- | --- |
| Flakes fall one pixel at a time | Everything works |
| Each flake is a short vertical streak | The fonts work, the blink masks do not |
| No flakes | The fonts did not load, or the digits did not join |
| Digits or colons on the picture | iOS wrote a character the fonts do not cover |

Say whether the app and the widget differ.

## Parts

- `Shared/Snow.swift`: the snow, used by the app and the widget.
- `UITests/HomeScreenTests.swift`: adds the widget to the simulator's Home Screen for the pictures.
- `Shared/Fonts/GardenSnowFar1.ttf`, `Far2`, `Mid`, `Near`: seconds 00 to 59 become frames 0 to 29.
- `Shared/Fonts/GardenSnowBlink.ttf`: a solid block on even seconds, nothing on odd ones.
- `tools/mkfont.py Shared/Fonts` builds the fonts (needs fontTools). Speeds, density and
  drift are the `GROUPS` table at its top.
- `tools/verify.py Shared/Fonts` shapes 608 clock strings per font and replays all 690
  steps of the 60 s loop from the glyphs (needs uharfbuzz).

69 lines of timer text in all: 23 that draw and 46 that blink.
