# All-in Ai brand guide: logo, colours and icons

The look of **All-in Ai**, formerly Model Poker. The design is called *Redline*, and it is made for light backgrounds.

![The All-in Ai logo on ivory. A speedometer spans the two letters l, a club and a heart dot the two letters i, and the word Ai is red.](logos/all-in-ai-logo-horizontal-on-ivory.png)

[The sheet with the logo, the icon and the header mockups](All-in-Ai-Redline.png)

## The name

Write **All-in Ai** in text and in alternative text: with the hyphen, the space, a capital A and a small i in Ai.

## Colours

| Colour | Hex | Use |
| --- | --- | --- |
| Charcoal | `#231F29` | Lettering |
| Vermilion | `#AB2C18` | Accent, and the word Ai |
| Magnolia | `#D9DFCA` | The pale header |
| Ivory | `#FBF5E6` | Background for the logo and the icons |

White is a good background too. The web manifest's theme colour `#C3CBB2` matches the page of the app.

## Start with the SVG

Use [all-in-ai-logo-horizontal-on-light.svg](logos/all-in-ai-logo-horizontal-on-light.svg) for a header on the web. It holds the exact letter shapes, needs no font and has no background rectangle. Use an image element and keep its natural proportions. The small chart in the spade is a detail that fades at small sizes.

The dark lettering disappears on a dark background. There, use the ivory picture, or put the logo on an ivory panel.

| Use | File | Details |
| --- | --- | --- |
| Web or scaled artwork | [Horizontal SVG](logos/all-in-ai-logo-horizontal-on-light.svg) | 626 × 138 view box, ready for the pale header or ivory |
| Slides, email or documents | [Horizontal PNG on ivory](logos/all-in-ai-logo-horizontal-on-ivory.png) | 3840 × 960, finished opaque image |
| Mobile master | [Square PNG](app-icons/all-in-ai-app-icon-master-1024x1024.png) | 1024 × 1024, opaque ivory, no rounded corners |
| Scalable icon | [Square SVG](app-icons/all-in-ai-app-icon.svg) | Same composition as the master |
| Android or store | [Android PNG](app-icons/all-in-ai-app-icon-android-512x512.png) | 512 × 512, full icon |
| Adaptive web icon | [Maskable PNG](favicons/android-chrome-maskable-512x512.png) | Extra padding keeps the art within the central safe circle |

Leave clear space around the logo at least as wide as the heart.

## Header placement

The example assumes that the site runs at the root of its domain and that the logo is served from `/brand/`. Use the existing home link or an element like it, and keep the app's own navigation and compact layout.

```html
<a class="wordmark" href="/">
  <img class="brand-logo" src="/brand/all-in-ai-logo-horizontal-on-light.svg"
       alt="All-in Ai" width="626" height="138">
</a>
```

```css
.brand-logo {
  display: block;
  width: 188px;
  height: auto;
}
@media (max-width: 700px) {
  .brand-logo { width: 116px; }
}
```

These widths give heights of about 41 and 26 CSS pixels. The breakpoint is an example: match the 116-pixel width to the app's compact header if it uses a container query.

## Browser and installation icons

Serve the **contents** of [`favicons/`](favicons/) at the site root. The web manifest and the Windows tile file use paths from the root. If you deploy under a folder, change the paths and the start address together. Check the icon tags you already have for duplicates, and keep any manifest settings that control the app's identity, scope or launch.

```html
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#C3CBB2">
<meta name="msapplication-config" content="/browserconfig.xml">
```

The ICO holds the three small browser sizes. At 16 pixels the red needle stands alone within the spade. The 32 and 48 pixel pictures keep the arc of the gauge. The Apple icon is 180 pixels, the Android web icons are 192 and 512 pixels, and the extra 512 pixel maskable file is declared separately. The Windows tile is 150 pixels. Let each platform round the corners itself.

## Also here

- [`banner.png`](banner.png), the picture at the top of the README.
- [`social-preview.png`](social-preview.png), 1280 × 640, the picture for link previews of the repository.

---

[Back to the start](../../README.md)
