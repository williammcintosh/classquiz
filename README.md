# Class Quiz

**Live site:** [classquiz.co.nz](https://classquiz.co.nz/)

Class Quiz is a 100% client-side static web app that helps teachers learn student names from KAMAR Web class-list PDFs. It is plain HTML, CSS, and JavaScript with no build step.

## For teachers

1. In KAMAR Web, go to **Reporting → Student Lists → Photos & Barcodes**, filter your class, click **Actions**, choose a photo format, and download the **PDF**. You can also export from **Teachers → Details → Class Lists**; see [About](about.html) for the illustrated guide.
2. Open [Class Quiz](https://classquiz.co.nz/) and choose the PDF. Class Quiz automatically detects **ID Cards**, **Photos (Small, No Header)**, **Photos (Small)**, **Photos (Medium)**, and **Photos (Large)**.
3. Check the class list and start learning with Learn Mode, matching, typing, flashcards, or the other practice games.

To try it first, click **Try Example Class**. The bundled example PDF contains only a demonstration class using public-domain NASA astronaut portraits.

## Privacy and security

- **Zero server storage:** PDFs are read entirely in the browser. Student names and photos are never uploaded. There is no backend or server-side database.
- **Zero tracking:** No analytics, advertising, or tracking scripts.
- **Zero external CDNs:** All scripts, styles, and assets are served by the site itself. [PDF.js](https://mozilla.github.io/pdf.js/) 4.10.38 is self-hosted in `vendor/pdfjs/`.
- **Memory only by default:** Closing or refreshing the tab clears the class. If a teacher opts in to **Remember classes on this device**, the browser saves the extracted class data (not the original PDF) in IndexedDB. **Clear saved classes** removes it. Leave this option off on shared computers.
- **Strict Content Security Policy:** [`_headers`](_headers) defines the CSP and other security headers for Cloudflare Pages. It blocks third-party resources and form submissions. GitHub Pages and Python's local server do not apply `_headers`; Cloudflare Pages does.

IT staff can verify this by opening the browser's developer tools, selecting the **Network** panel, and then loading a test PDF. Once the site itself has loaded, reading a PDF and playing the quiz make no network requests.

## Run locally

No installation or build step is required. Use a local web server rather than opening `index.html` directly, because the app uses JavaScript modules.

```bash
git clone https://github.com/williammcintosh/classquiz.git
cd classquiz
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000).

## Files

| Path | Contents |
| --- | --- |
| `index.html` | The quiz app |
| `js/pdf-parser.js`, `js/parse-class-info.js` | KAMAR PDF parsing |
| `js/` | Quiz logic, interface, local storage, and generated sound effects |
| `assets/` | Styles and the demonstration class PDF |
| `images/` | Logo and KAMAR export guide |
| `vendor/pdfjs/` | Self-hosted PDF.js, character maps, and fonts |
| `_headers` | Security headers for Cloudflare Pages |
| `CNAME` | Custom domain for GitHub Pages |

## Hosting

Serve the repository root as a static site. On Cloudflare Pages, use no build command and set the output directory to the repository root.

Never commit real class-list PDFs, student names, or student photos. The only PDF allowed by `.gitignore` is the demonstration file `assets/example-classlist.pdf`.

## License

[MIT](LICENSE), Copyright (c) 2026 William McIntosh. PDF.js is distributed by Mozilla under the Apache License 2.0; bundled font licenses are in `vendor/pdfjs/standard_fonts/`.
