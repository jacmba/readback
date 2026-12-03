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
- `source/installer-source.png`: the photo of the installer images (to come, see below).

Generated files in `out/` (committed): `readback.ico` (16-256 px), `readback-256/64/32/16.png`, `readback-mono-64.png`,
`jacinsoft-256.png`, `jacinsoft-white-256.png`, and once the photo exists `installer-background.png` (1280x840 = 640x420
@2x, dark gradient on the left 45% for white text) and `installer-banner.png` (1280x160 darkened strip).

## Regenerate

```powershell
powershell -ExecutionPolicy Bypass -File branding\build.ps1
```

Builds `branding/tools` (Qt 6 Core/Gui/Svg console tool `brandtool`, build dir `build\branding`) with MSVC and rewrites
`out/`. Commands: `png <svg> <out> <size>`, `ico <out> <small.svg> <full.svg>`,
`image <in> <out> [crop=x:y:w:h] [resize=WxH] [darken=0..1] [gradient=leftPct:alphaPct]`.

## Installer image (Google Flow)

One 16:9 landscape image serves the installer background (Welcome and Finish pages, text over the left side) and the
banner (a thin horizontal strip of it). So: the subject in the right half, a quiet dark left side, and an interesting
horizontal band across the middle. No text, no logos, no real airline livery.

Prompt:

> Cinematic photograph from inside a modern airliner cockpit at night, cruising high over the ocean. The view looks
> across the captain's side toward the windshield: a deep blue night sky with a thin band of dawn light on the horizon
> and scattered stars. On the right half of the frame, the glare shield and the center pedestal glow softly with cyan
> and green datalink screens, out of focus, abstract lines of light, no legible text. The left half of the frame is
> dark and calm: night sky and shadowed cockpit panel, ideal for overlaying white text. Subtle reflections on the
> windshield, shallow depth of field, photorealistic, high detail, cool blue tones with cyan and green accents. No
> people, no text, no logos, no brand markings. 16:9.

Alternative (exterior):

> Photorealistic wide shot of a generic white twin-engine airliner cruising above a sea of clouds at blue hour, seen
> from slightly behind and above, placed in the right third of the frame. Very faint thin cyan light lines arc from the
> aircraft up into the sky, suggesting a data link to a distant satellite. The left two thirds are a smooth dark blue
> sky gradient with a few stars, empty and calm, ideal for overlaying white text. No airline livery, no logos, no
> registration, no text. Cinematic, high detail, 16:9.

Save the chosen image as `source/installer-source.png` (or convert it to PNG) and run `build.ps1`; then tune the crops
in `build.ps1` to the image (the banner should cut across its most interesting band).
