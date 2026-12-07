# SP-02 — Kiosk camera kit: shortlist and test plan (DRAFT)

**Status:** draft research by Claude, 5 Dec 2026. Nothing bought, nothing decided. An owner (Ravindra, per DEC-41) chooses what to order.
**Decision this serves:** DEC-36 (P-D2, option B): a mid-range 1080p webcam whose exposure and white balance lock from the browser, a soft panel light and a grey card, about ₹8,000–12,000 per kiosk. Since DEC-49, SP-05 locks **exposure** always and **white balance** only when the grey card is in use, so both locks still matter.

## 1. What the webcam must do (from PERCEPTION_PLAN §2)

| Must | How we check it on the actual unit |
|---|---|
| 1080p at ≥ 24 fps | SP-01 lab page shows resolution and fps |
| `getCapabilities()` lists `exposureMode` with `"manual"` (or `"continuous"` + `exposureTime`) | SP-01 lab page "camera lock" readout |
| `getCapabilities()` lists `whiteBalanceMode` with `"manual"` + `colorTemperature` | same |
| The lock **holds**: `getSettings()` after 30 s and after a page reload still reports the locked values | apply, wait, read back; reload and repeat |
| Works on the kiosk OS + Chrome we plan to use | test on that machine, not only the laptop |
| Bought from a seller with a return window | check before ordering |

## 2. Candidates (prices are listings seen 5 Dec 2026, **not verified on Amazon.in today**)

| Model | Listed price (₹) | Why it is on the list | Known risk |
|---|---|---|---|
| **Logitech C920 / C920 HD Pro** | ~6,500–9,000 | Long-standing standard UVC webcam; exposes manual exposure and white balance as UVC controls | Reports say its white balance **reverts to auto in a new session**, and on macOS exposure can reset when video starts — so the "lock holds after reload" test is essential; our code must re-apply the lock every scan (it already does per DEC-50) |
| **Logitech Brio 300** | ~7,300 | Newer mid-range 1080p model | Whether Chrome exposes manual exposure/WB for it is **unknown** — test before committing |
| **Logitech C922 Pro** | ~10,800–15,300 (sources disagree) | Same sensor family as C920, 60 fps at 720p | Same revert risk as C920; may exceed budget once the light is added |
| Logitech Brio 100 (budget control) | ~2,800–3,500 | Cheap fallback / second test unit | Lower-end; manual control support **unknown** |

No source found confirmed a Chrome `getCapabilities()` readout for any of these models, so **every candidate must be tested on the unit** — that is exactly what DEC-36 asks for.

**Suggested buy for testing:** one C920 (best-documented manual controls) plus one Brio 300, both from a seller with a return window; keep whichever passes §1, return the other.

## 3. Grey card

| Option | Listed price (₹) | Note |
|---|---|---|
| JJC GC-1, 20 × 25 cm, 18 % grey + white, pack of 2 | ~680 (Flipkart) | Enough for development and the kiosk; the spare can go to the evaluation kit |
| JJC GC-3, grey/white/black set | ~990 (Flipkart) | Black card lets us sanity-check exposure too |

A card around 20 × 25 cm is easy for a shopper to hold in frame; huge foldable reflectors (60 cm) are unnecessary.

## 4. Panel light

Not price-researched yet. What to look for: a soft (diffused) LED panel, **CRI ≥ 95**, adjustable colour temperature (bi-colour, ~3200–5600 K) so we can set it to match the shop and then fix it, mounted beside or around the camera at face height. A ring light also works but gives a ring reflection in the eyes; that does not affect skin sampling.

## 5. Rough kit cost

C920 (~7,000) + grey card (~700) + panel light (est. 2,000–4,000, unverified) ≈ **₹10,000–12,000**, inside DEC-36's range. A Brio 300 kit is about the same.

## 6. Test plan once a unit arrives (~30 min)

1. Plug in; open the kiosk lab page (`kiosk-lab` preview, port 5175) in Chrome.
2. Record what the camera-lock readout shows for exposure and white balance (screenshot).
3. Run "Skin scan v2" with "Lock camera" on, card unticked and then ticked; note whether the lock applied.
4. Wait 30 s, read the settings again; reload the page and repeat steps 2–3.
5. Three scans of the same person under the panel light; the depth group should match each time.
6. Write the results into `SP-02` in the checklist and keep or return the unit.

## Sources

- Ceedo, webcam exposure / white balance guides: https://www.ceedo.com/how-to-adjust-webcam-exposure-white-balance/
- FIRST Tech Challenge, AprilTags booklet (C920 exposure modes, WB reverting to auto): https://ftc-docs-cdn.ftclive.org/booklets/en/april_tags.pdf
- Logitech C920 settings on Mac (exposure reset): https://lors.ai/webcam-works/guides/logitech-webcam-settings-mac
- W3C media-capture log on Chrome's exposure implementation (2018, may be outdated): https://lists.w3.org/Archives/Public/public-media-capture-logs/2018Mar/0016.html
- Prices: https://www.smartprix.com/computer_webcams/logitech-brand , https://reviehub.in/best-webcam-in-india-with-price-2026-top-5-tested/ , https://getpc.co.in/parts/webcam/logitech-brio-100
- Grey cards: https://www.flipkart.com/jjc-2-1-white-balance-gc-1-20-x-25-cm-grey-card/p/itme344guxhagh6h , https://www.flipkart.com/jjc-3-in-1-digital-grey-card-5-12-cm-x-3-93/p/itmesag8y88yhggv
