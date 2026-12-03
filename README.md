![Negar — Sketch freely. Stay minimal.](assets/negar-banner.svg)

<div align="center">

**A focused canvas for drawing, annotation and ideas.**

[Open Negar](https://here-is-leo.ir/Negar/) · [Repository](https://github.com/here-is-leo/Negar) · [فارسی](#فارسی)

![Stable](https://img.shields.io/badge/STATUS-STABLE-9BC7A5?style=flat-square&labelColor=18372F)
![Vanilla JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=111111)
![HTML5 Canvas](https://img.shields.io/badge/RENDERING-HTML5%20CANVAS-294D42?style=flat-square)
![RTL](https://img.shields.io/badge/DESIGNED_FOR-RTL-294D42?style=flat-square)
![MIT](https://img.shields.io/badge/LICENSE-MIT-9BC7A5?style=flat-square&labelColor=18372F)

</div>

---

## Negar — sketch freely, stay focused

Negar is a browser-based drawing and annotation workspace. Its canvas combines a speed-responsive pen, shape tools, editable right-to-left text, a translucent highlighter, image and PDF import, selection and layer controls.

[**Launch the app →**](https://here-is-leo.ir/Negar/)

![A visual overview of the Negar canvas and its tools](assets/negar-capabilities.svg)

## What you can do

| Draw | Edit | Navigate | Export & collaborate |
|---|---|---|---|
| Freehand pen, highlighter, eraser and geometric shapes | Select, multi-select, move, resize, group, duplicate, lock and reorder | Pan, zoom, fit view and optional dot grid | PNG, SVG and PDF export; image/PDF import; share links and live rooms |

### Drawing tools

- **Pen:** smoothed freehand strokes with speed-responsive width and selectable pen styles.
- **Highlighter:** translucent strokes designed to keep underlying content visible.
- **Eraser:** remove drawn elements.
- **Shapes:** line, arrow, rectangle, ellipse, diamond, triangle and star.
- **Text:** add and edit text on the canvas, including Persian and RTL text.
- **Stencil library:** add reusable visual elements to the canvas.

### Editing and workspace

- Marquee selection and multi-selection.
- Move, resize, duplicate, group and ungroup elements.
- Lock elements and change their stacking order.
- Undo and redo.
- Autosave and restore the workspace in the browser.
- Light and dark themes.
- Import images and PDF documents.
- Share a drawing and collaborate through a live room.

## Keyboard shortcuts

| Tool / action | Shortcut |
|---|---|
| Select | `V` |
| Hand / pan | `H` |
| Pen | `P` |
| Highlighter | `M` |
| Eraser | `E` |
| Text | `T` |
| Line / Arrow | `L` / `A` |
| Rectangle / Ellipse | `R` / `O` |
| Undo / Redo | `Ctrl + Z` / `Ctrl + Shift + Z` |
| Copy / Cut / Paste | `Ctrl + C` / `Ctrl + X` / `Ctrl + V` |
| Duplicate | `Ctrl + D` |
| Select all | `Ctrl + A` |
| Delete selection | `Delete` |
| Pan canvas | Hold `Space` and drag, or use middle mouse |
| Zoom | `Ctrl` + mouse wheel |
| Reset zoom | `Ctrl + 0` |
| Help | `?` |
| Cancel current action | `Esc` |

## Run locally

Negar is a static web app. It does not require a frontend framework, package installation or build step.

```bash
git clone https://github.com/here-is-leo/Negar.git
cd Negar
python3 -m http.server 8080
```

Open `http://localhost:8080` in your browser.

You can also open `index.html` directly. Internet access is needed for the external libraries and the Vazirmatn font loaded by the current page. PDF handling and live collaboration use third-party libraries loaded from CDNs.

## Technology

| Area | Implementation |
|---|---|
| Application | Vanilla JavaScript (ES2020+) |
| Rendering | HTML5 Canvas 2D |
| Input | Pointer Events |
| Styling | Custom CSS |
| Local persistence | `localStorage` |
| PDF | PDF.js and jsPDF |
| Collaboration | PeerJS |
| Compression | LZ-String |
| Typography | Vazirmatn |

**No framework. No bundler.** Negar is framework-free, but it does load supporting third-party libraries from CDNs.

## Project structure

```text
Negar/
├── index.html
├── assets/
│   ├── css/
│   │   └── negar.css
│   ├── js/
│   │   ├── app.js
│   │   └── pdf-lazy.js
│   ├── negar-banner.svg
│   ├── negar-capabilities.svg
│   ├── negar-logo.svg
│   └── negar-logo.png
├── docs/
├── tests/
├── V1.2/
├── V1.3/
├── V1.4/
└── V1.5/
```

## سازنده

**ایلیا فراهانی (لئو) · Ilia Farahani (Leo)**

[GitHub / @here-is-leo](https://github.com/here-is-leo) · [وب‌سایت نگار](https://here-is-leo.ir/Negar/)

---

<a id="فارسی"></a>

## نگار — آزادانه طراحی کن، متمرکز بمان

نگار یک فضای طراحی و یادداشت‌گذاری در مرورگر است. قلم واکنش‌گرا به سرعت حرکت، ابزارهای ترسیم شکل، متن قابل‌ویرایش راست‌به‌چپ، هایلایتر نیمه‌شفاف، واردکردن تصویر و PDF و ابزارهای انتخاب و مدیریت لایه‌ها در یک بوم یکپارچه قرار گرفته‌اند.

[**ورود به نگار ←**](https://here-is-leo.ir/Negar/)

### قابلیت‌ها

- **ترسیم:** قلم نرم و واکنش‌گرا، هایلایتر و پاک‌کن.
- **شکل‌ها:** خط، فلش، مستطیل، بیضی، لوزی، مثلث و ستاره.
- **متن فارسی:** افزودن و ویرایش متن راست‌به‌چپ روی بوم.
- **ویرایش:** انتخاب تکی و چندگانه، جابه‌جایی، تغییر اندازه، گروه‌بندی، تکثیر، قفل و تغییر ترتیب عناصر.
- **کنترل بوم:** جابه‌جایی، بزرگ‌نمایی، تنظیم نما و شبکهٔ نقطه‌ای.
- **ذخیره و خروجی:** ذخیرهٔ خودکار در مرورگر و خروجی PNG، SVG و PDF.
- **ورودی فایل:** واردکردن تصویر و سند PDF.
- **همکاری:** اشتراک‌گذاری طرح و همکاری زنده از طریق اتاق.

### راه‌اندازی

```bash
git clone https://github.com/here-is-leo/Negar.git
cd Negar
python3 -m http.server 8080
```

سپس `http://localhost:8080` را در مرورگر باز کن.

نگار به فریم‌ورک، نصب پکیج یا فرایند build نیاز ندارد. برای بارگذاری کتابخانه‌های کمکی و فونت Vazirmatn باید به اینترنت متصل باشی. پردازش PDF و همکاری زنده نیز از کتابخانه‌های ثالثی استفاده می‌کنند که از CDN بارگذاری می‌شوند.

### میانبرهای مهم

| عملکرد | میانبر |
|---|---|
| انتخاب / جابه‌جایی بوم | `V` / `H` |
| قلم / هایلایتر / پاک‌کن / متن | `P` / `M` / `E` / `T` |
| خط / فلش | `L` / `A` |
| مستطیل / بیضی | `R` / `O` |
| واگرد / ازنو | `Ctrl + Z` / `Ctrl + Shift + Z` |
| کپی / برش / چسباندن | `Ctrl + C` / `Ctrl + X` / `Ctrl + V` |
| تکثیر | `Ctrl + D` |
| حذف | `Delete` |
| جابه‌جایی بوم | نگه‌داشتن `Space` و کشیدن |
| بزرگ‌نمایی | `Ctrl` + اسکرول |
| بازنشانی بزرگ‌نمایی | `Ctrl + 0` |
| راهنما | `?` |

---

<div align="center">

**NEGAR · نگار**

*Sketch freely. Stay minimal.*

</div>
