# Readback branding

## Brand

- **Product**: Readback. Symbol: an uplink bubble (ATC, cyan outline) answered by a downlink bubble (pilot, green)
  with a check mark: the clearance is read back.
- **Developer**: Jacinsoft (the "J" symbol, shared with Virtual Crew).
- **Colours**

| Use | Hex |
| --- | --- |
| Icon background / dark UI | `#0B0F14` |
| Uplink / datalink cyan | `#22D3EE` |
| Downlink / readback green | `#34D399` |
| Jacinsoft navy | `#0B1F3A` |
| Jacinsoft amber | `#F5A623` |
| Monochrome glyph (EFB app icon) | `#FFFFFF` |

## Files

Hand-made vector files (viewBox 0 0 256 256):

- `readback-symbol.svg`: colour symbol on transparent (EFB app header).
- `readback-icon.svg`: symbol on the `#0B0F14` rounded square (installer, Windows icon 48 px and up).
- `readback-icon-small.svg`: bigger symbol and thicker outline, for 16-32 px.
- `readback-mono.svg`: all white, no masks (the gap and the check are geometry), for the EFB app grid. Copied to
  `efb/PackageSources/Readback/src/Assets/app-icon.svg`; the colour symbol is copied as `readback-symbol.svg` there.
- `jacinsoft-symbol.svg`, `jacinsoft-symbol-white.svg`: the J, in colour and all white.
- `source/installer-source.png`: the source image of the installer background and banner (Google Flow, see below).

Generated files in `out/` (committed): `readback.ico` (16-256 px), `readback-256/64/32/16.png`, `readback-mono-64.png`,
`jacinsoft-256.png`, `jacinsoft-white-256.png`, `installer-background.png` (1280x840 = 640x420
@2x, dark gradient on the left 45% for white text) and `installer-banner.png` (1280x160 darkened strip).

## Regenerate

```powershell
powershell -ExecutionPolicy Bypass -File branding\build.ps1
```

Builds `branding/tools` (Qt 6 Core/Gui/Svg console tool `brandtool`, build dir `build\branding`) with MSVC and rewrites
`out/`. Commands: `png <svg> <out> <size>`, `ico <out> <small.svg> <full.svg>`,
`image <in> <out> [crop=x:y:w:h] [resize=WxH] [darken=0..1] [gradient=leftPct:alphaPct]`.

## Installer image (Google Flow)

One 16:9 image serves the installer background (Welcome and Finish pages, text over the left side) and the
banner (a thin horizontal strip of it). So: the subject in the right half, a quiet dark left side, and an interesting
horizontal band across the middle. No text, no logos, no real airline livery.

`source/installer-source.png` (1376x768) was made with this prompt. Photographic cockpit scenes were dropped: they
were either too generic or, when asked for specific datalink devices, physically absurd.

> Minimalist cinematic digital artwork, 16:9, high-end aviation technology aesthetic. Deep navy-black night background.
> On the right half, the dark curved horizon of the Earth seen from very high altitude over the ocean, with a faint grid
> of latitude and longitude lines. A small white airliner silhouette seen from above flies along a thin glowing cyan
> flight-path line. From the aircraft, a delicate dotted cyan line rises to a tiny satellite high in the upper right
> corner, and a dotted green line returns down to the aircraft, suggesting a two-way data link. Near the aircraft, a few
> short lines of soft glowing cyan monospaced characters float in the air, blurred and out of focus, not legible. The
> left half is almost empty: a smooth dark gradient with a few faint stars, ideal for overlaying white text. Clean,
> elegant, subtle glow, no clutter. No logos, no brand names, no readable text.

Crops (in `build.ps1`): background `crop=206:0:1170:768` (globe, aircraft and satellite on the right, dark left side);
banner `crop=206:385:1170:146` (strip across the aircraft and its data link). A new image needs new crops.
