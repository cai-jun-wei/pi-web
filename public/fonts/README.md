# Bundled fonts

These fonts are served locally. Their `@font-face` rules and the IntelliJ theme's
font stacks are in `app/globals.css`. Both families include normal and italic
variable faces; other themes keep their existing defaults.

- **Inter 4.1** — https://github.com/rsms/inter/tree/v4.1
  - `inter/InterVariable.woff2` and `inter/InterVariable-Italic.woff2` are the
    original files from `docs/font-files/` in that release.
  - License: SIL Open Font License 1.1, reproduced in `inter/OFL.txt`.
- **JetBrains Mono 2.304** — https://github.com/JetBrains/JetBrainsMono/tree/v2.304
  - `jetbrains-mono/JetBrainsMono.woff2` and `JetBrainsMono-Italic.woff2` are
    lossless WOFF2 encodings of `fonts/variable/JetBrainsMono[wght].ttf` and
    `JetBrainsMono-Italic[wght].ttf` from that release, generated with FontTools
    (`font = TTFont(source); font.flavor = "woff2"; font.save(destination)`).
    Glyphs, names, character coverage and variation axes are preserved.
  - License: SIL Open Font License 1.1, reproduced in `jetbrains-mono/OFL.txt`.
