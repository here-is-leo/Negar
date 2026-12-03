::: {align="center"}
`<img src="assets/negar-banner.svg" width="100%" alt="Negar — a calm canvas for ideas" />`{=html}

`<br/>`{=html}

`<a href="https://here-is-leo.ir/Negar/">`{=html}`<strong>`{=html}OPEN
NEGAR ↗`</strong>`{=html}`</a>`{=html}   ·  
`<a href="#فارسی">`{=html}فارسی`</a>`{=html}   ·  
`<a href="#english">`{=html}English`</a>`{=html}

`<br/>`{=html}`<br/>`{=html}

![Stable](https://img.shields.io/badge/STATUS-STABLE-9BC7A5?style=flat-square&labelColor=18372F)
![Vanilla
JS](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=111111)
![Canvas](https://img.shields.io/badge/RENDERING-HTML5%20CANVAS-294D42?style=flat-square)
![RTL](https://img.shields.io/badge/DESIGNED_FOR-RTL-294D42?style=flat-square)
![License](https://img.shields.io/badge/LICENSE-MIT-9BC7A5?style=flat-square&labelColor=18372F)

**A quiet place to think with your hands.**
:::

------------------------------------------------------------------------

`<a id="english">`{=html}`</a>`{=html}

## Negar --- sketch freely, stay focused

Negar is a browser-based drawing and annotation workspace built around a
simple idea: the canvas should feel natural, and the tools should stay
out of your way. It combines a speed-responsive pen, precise shapes,
editable RTL text, highlighting, selection and layer controls in one
focused workspace.

**[Try Negar in your browser →](https://here-is-leo.ir/Negar/)**

`<img src="assets/negar-capabilities.svg" width="100%" alt="A visual overview of Negar's drawing, annotation, editing and collaboration tools" />`{=html}

### What you can do

  ---------------------------------------------------------------------------------
  Draw                        Arrange           Review            Share
  --------------------------- ----------------- ----------------- -----------------
  Pressure/speed-responsive   Select, move,     Undo/redo, text   Live
  pen, highlighter and eraser resize,           editing, zoom,    collaboration
                              duplicate, lock   pan and dot grid  rooms and
                              and reorder                         portable exports
                              elements                            

  ---------------------------------------------------------------------------------

**A closer look**

-   **Natural strokes** --- smoothed freehand drawing with
    speed-responsive line width and three pen styles.
-   **Shape toolkit** --- lines, arrows, rounded rectangles, ellipses,
    diamonds, triangles and stars.
-   **Text that belongs on the canvas** --- editable text with
    right-to-left support.
-   **Highlight without hiding** --- translucent marker strokes that
    preserve the visibility of content underneath.
-   **Precise editing** --- marquee selection, multi-select, resize
    handles, copy/paste, duplicate, lock and layer ordering.
-   **A canvas that moves with you** --- pan, zoom, fit-to-content and
    optional dot grid.
-   **Keep and export your work** --- automatic browser storage plus
    PNG, SVG and PDF export. PDF pages can also be imported.
-   **Work together** --- create a room and invite collaborators with
    its room code.

### The toolset

  Tool                            Shortcut      Purpose
  --------------------------- ----------------- ---------------------------------------
  Select                             `V`        Select, move, resize and multi-select
  Hand                               `H`        Pan around the canvas
  Pen                                `P`        Freehand drawing
  Highlighter                        `M`        Translucent marker strokes
  Eraser                             `E`        Remove strokes and shapes
  Text                               `T`        Add editable RTL-aware text
  Line / Arrow                    `L` / `A`     Draw straight lines and arrows
  Rectangle / Ellipse             `R` / `O`     Create geometric shapes
  Diamond / Triangle / Star    `D` / `G` / `S`  Add additional shapes

Each drawable element can carry its own color, width, opacity, dash
style and fill settings.

### Keyboard shortcuts

```{=html}
<details>
```
```{=html}
<summary>
```
`<strong>`{=html}Editing`</strong>`{=html}
```{=html}
</summary>
```
  Action                          Shortcut
  ------------------------------- ---------------------------------------------
  Undo / Redo                     `Ctrl + Z` / `Ctrl + Shift + Z`
  Copy / Cut / Paste              `Ctrl + C` / `Ctrl + X` / `Ctrl + V`
  Duplicate                       `Ctrl + D`
  Select all / Delete             `Ctrl + A` / `Delete`
  Nudge selection                 Arrow keys · hold `Shift` for a larger step
  Bring forward / Send backward   `Ctrl + ]` / `Ctrl + [`

```{=html}
</details>
```
```{=html}
<details>
```
```{=html}
<summary>
```
`<strong>`{=html}Canvas & navigation`</strong>`{=html}
```{=html}
</summary>
```
  Action                  Shortcut
  ----------------------- -------------------------------------------------------
  Pan                     Hold `Space` and drag, or use the middle mouse button
  Zoom                    `Ctrl` + mouse wheel
  Zoom in / out           `Ctrl + +` / `Ctrl + -`
  Reset zoom              `Ctrl + 0`
  Toggle help             `?`
  Cancel current action   `Esc`

```{=html}
</details>
```
```{=html}
<details>
```
```{=html}
<summary>
```
`<strong>`{=html}Canvas gestures`</strong>`{=html}
```{=html}
</summary>
```
  Gesture                     Result
  --------------------------- ---------------------------------
  Right-click on canvas       Open the context menu
  Double-click text           Edit text in place
  `Alt` + click an element    Duplicate and drag
  `Ctrl` + click an element   Add it to the current selection
  Marquee drag to the right   Intersection selection
  Marquee drag to the left    Fully enclosed selection

```{=html}
</details>
```
### Run locally

Negar is a static web application. There is no build command or bundler.

``` bash
git clone https://github.com/here-is-leo/Negar.git
cd Negar
python3 -m http.server 8080
```

Open `http://localhost:8080` in a modern browser.

You can also open `index.html` directly. For PDF tools, collaboration
and remote font loading, an internet connection is required because the
current page loads supporting libraries and the Vazirmatn font from
CDNs.

### Under the hood

  Area                          Implementation
  ----------------------------- -------------------------------------
  Application                   Vanilla JavaScript (ES2020+)
  Drawing                       HTML5 Canvas 2D
  Input                         Pointer Events
  Styling                       Custom CSS and theme variables
  Local persistence             `localStorage`
  PDF handling                  PDF.js and jsPDF
  Compression / collaboration   LZ-String and PeerJS
  Typography                    Vazirmatn, loaded from Google Fonts

The app does not use a frontend framework or a build pipeline. Some
optional capabilities rely on third-party libraries loaded from CDNs;
therefore, Negar is **framework-free**, not dependency-free.

### Project layout

``` text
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
└── tests/
```

### Credits

Designed and developed by **Ilia Farahani (Leo)**.

[GitHub · @here-is-leo](https://github.com/here-is-leo) · [Project
website](https://here-is-leo.ir/Negar/)

------------------------------------------------------------------------

`<a id="فارسی">`{=html}`</a>`{=html}

## نگار --- آزادانه بکش، متمرکز بمان

نگار یک فضای طراحی و یادداشت‌گذاری در مرورگر است که با یک ایده ساخته شده:
بوم باید طبیعی و روان باشد و ابزارها نباید مزاحم فکر کردن و خلق کردن
شوند. قلم حساس به سرعت، ابزارهای ترسیم شکل، متن قابل‌ویرایش راست‌به‌چپ،
هایلایتر، انتخاب و مدیریت لایه‌ها در یک محیط یکپارچه کنار هم قرار
گرفته‌اند.

**[ورود به نگار و شروع طراحی ←](https://here-is-leo.ir/Negar/)**

### با نگار چه کارهایی می‌توانی انجام بدهی؟

  -----------------------------------------------------------------------
  ترسیم             چیدمان            بازبینی           همکاری
  ----------------- ----------------- ----------------- -----------------
  قلم واکنش‌گرا،     انتخاب، جابجایی،  واگرد و ازنو،     ساخت اتاق و
  هایلایتر و پاک‌کن  تغییر اندازه،     ویرایش متن، زوم،  همکاری زنده با کد
                    تکثیر، قفل و      جابجایی بوم و     ورود
                    ترتیب لایه‌ها      شبکه              

  -----------------------------------------------------------------------

**قابلیت‌های اصلی**

-   **ترسیم طبیعی:** خطوط نرم‌شده با ضخامت واکنش‌گرا به سرعت حرکت و سه سبک
    قلم.
-   **مجموعهٔ شکل‌ها:** خط، فلش، مستطیل گوشه‌گرد، بیضی، لوزی، مثلث و ستاره.
-   **متن راست‌به‌چپ:** افزودن متن قابل‌ویرایش در هر نقطه از بوم.
-   **هایلایت خوانا:** ماژیک نیمه‌شفاف که محتوای زیر خود را پنهان نمی‌کند.
-   **ویرایش دقیق:** انتخاب کادری و چندگانه، دستگیره‌های تغییر اندازه،
    کپی، چسباندن، تکثیر، قفل و تغییر ترتیب لایه‌ها.
-   **کنترل بوم:** جابجایی، بزرگ‌نمایی، جا دادن محتوا در نما و شبکهٔ
    نقطه‌ای اختیاری.
-   **ذخیره و خروجی:** ذخیرهٔ خودکار در مرورگر و خروجی PNG، SVG و PDF؛
    همچنین امکان وارد کردن صفحات PDF.
-   **همکاری زنده:** ساخت اتاق و دعوت دیگران با کد اتاق.

### راه‌اندازی روی سیستم شخصی

نگار یک برنامهٔ استاتیک است و به دستور build یا bundler نیاز ندارد.

``` bash
git clone https://github.com/here-is-leo/Negar.git
cd Negar
python3 -m http.server 8080
```

سپس نشانی `http://localhost:8080` را در مرورگر باز کن.

باز کردن مستقیم فایل `index.html` نیز ممکن است. برای ابزارهای PDF،
همکاری آنلاین و دریافت فونت از راه دور، اتصال اینترنت لازم است؛ زیرا
کتابخانه‌های کمکی و فونت Vazirmatn از CDN بارگذاری می‌شوند.

### فناوری‌های استفاده‌شده

  بخش                  فناوری
  -------------------- ---------------------------
  هستهٔ برنامه          JavaScript خالص (ES2020+)
  ترسیم                HTML5 Canvas 2D
  دریافت ورودی         Pointer Events
  ظاهر                 CSS سفارشی و متغیرهای تم
  ذخیره‌سازی محلی       `localStorage`
  پردازش PDF           PDF.js و jsPDF
  فشرده‌سازی و همکاری   LZ-String و PeerJS
  تایپوگرافی           Vazirmatn از Google Fonts

نگار از فریم‌ورک رابط کاربری و فرایند build استفاده نمی‌کند؛ با این حال،
برخی قابلیت‌های جانبی به کتابخانه‌های ثالثی وابسته‌اند که از CDN بارگذاری
می‌شوند. بنابراین توصیف دقیق آن **بدون فریم‌ورک** است، نه «بدون هیچ
وابستگی».

### ساختار پروژه

``` text
Negar/
├── index.html
├── assets/
│   ├── css/negar.css
│   ├── js/app.js
│   ├── js/pdf-lazy.js
│   ├── negar-banner.svg
│   ├── negar-capabilities.svg
│   ├── negar-logo.svg
│   └── negar-logo.png
├── docs/
└── tests/
```

### سازنده

**ایلیا فراهانی (لئو)**

[گیت‌هاب · @here-is-leo](https://github.com/here-is-leo) · [وب‌سایت
نگار](https://here-is-leo.ir/Negar/)

------------------------------------------------------------------------

::: {align="center"}
**NEGAR · نگار**

*Sketch freely. Stay minimal.*

`<a href="#english">`{=html}Back to top ↑`</a>`{=html}
:::
