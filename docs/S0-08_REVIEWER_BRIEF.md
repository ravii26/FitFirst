# S0-08 — Brief for the privacy / DPDP reviewer (DRAFT)

**Status:** draft by Claude, 5 Dec 2026, for Ravindra to edit and send. It is **not legal advice** and decides nothing. Claude does not know Indian law well enough to answer these questions; the reviewer does. Owner of S0-08: Ravindra (DEC-41).
**Why now:** no shopper may see the skin or body scan until S0-08 is done (PERCEPTION_PLAN §7, SP-11), and SP-03 (Het) needs the reviewer's consent wording before recruiting the 200 evaluation volunteers. DPDP obligations apply in full from **13 May 2027**.

---

## 1. What FitFirst is (one paragraph to send)

FitFirst is software for Indian clothing shops. A shopper uses an in-store kiosk (or their own phone) to get 3 outfit suggestions that suit them and are in stock in their size. Shop staff use a dashboard for stock and sales. We are a two-person team preparing a pilot in one shop. The shop would be the data fiduciary and FitFirst its processor (our working assumption, MASTER_PLAN "Legal"), with AI providers as sub-processors.

## 2. What personal data we handle — today and planned

| Data | Where it is processed | Stored? | Status |
|---|---|---|---|
| Skin-tone group, body-shape group, gender, size, style preferences per visit | Kiosk → our backend (Postgres) | Yes, as a visit record with a time stamp; **no name, phone or photo** | Live in the prototype |
| Face video for the skin-tone scan | **On the device only** (browser), 20–30 frames | No image stored or sent | Built, switched off for shoppers |
| Full-body phone photo for the body-type estimate (adults only) | **In the shopper's phone browser only** | Discarded; only the result (shape, ratios, height band, confidence) is kept with the visit | Planned (SP-07) |
| Shopper photo for virtual try-on | Sent to a third-party AI provider (Google models via a gateway such as AICredits/OpenRouter) | Planned: private India-region storage, deleted within 24 h | Demo only, not in the product (D-12 open) |
| Evaluation set: photos + stylist labels of 200 consenting adult volunteers | Our evaluation tool | Yes, encrypted, deleted at the end of the study | Planned (SP-03) |
| Garment photos uploaded by staff | Sent to an AI provider for tagging | Yes | Live — not personal data, listed for completeness |
| Possible later: phone number / WhatsApp for sharing picks, e-bills, saved profile | Backend + WhatsApp Business API | Yes | Ideas only, nothing built, needs an owner decision |
| Bills (if the shop uses FitFirst billing) | Backend | Kept for GST retention (72 months, to be confirmed with a CA) | Planned, path B only |

Minors: under-18s get no camera, no body estimate and no try-on (planned rule).

## 3. Questions for the reviewer

**Roles and contracts**
1. Is "shop = data fiduciary, FitFirst = processor" right for a kiosk the shop runs but we built and host? What must the processor agreement (DPA) with each shop contain?
2. For an AI provider reached through a gateway (AICredits / OpenRouter), what do we need from the gateway and from Google before any shopper photo goes through it?
3. Do the on-device scans (no image leaves the device) still count as processing personal data under DPDP? Does the stored result (skin-tone group, body-shape group) count as personal data when no name or phone is attached?

**Consent and notice**
4. Is a separate, optional consent per purpose (face scan, body photo, try-on sending a photo to a provider, saving a profile, WhatsApp) the right structure? How should each be recorded (notice version, language, time)?
5. The notice must be in English, Hindi and Gujarati. Is a short on-screen notice plus a QR to the full notice enough at a kiosk?
6. How do we handle age? Is self-attestation ("I am 18 or over") enough for the body photo and try-on, or do we need more?
7. Please review the consent form for the 200-person evaluation (photos kept encrypted and deleted at the end; a stylist labels each person in person). We will send the draft separately.

**Retention and rights**
8. How long may we keep the per-visit record (tone, shape, size, preferences)? V2 assumed 90 days (D-24); is that defensible, and does it need to be shorter?
9. A shopper has no account; how should we let them see, correct or erase their data (e.g. by the visit code on their screen)?
10. GST law requires bills to be kept for years; how do we document that exception to minimisation?

**Sensitive areas**
11. Skin colour and body shape are sensitive topics in India. Are there any rules (or advertising / consumer-protection guidance) on how we describe them? Our own rules: neutral numbered tone groups, unnamed body drawings, no "fairer" or weight words.
12. Try-on images: what does the IT Amendment Rules 2026 labelling ("AI-generated preview" + metadata) require in practice?
13. What must our breach runbook contain (who to tell, within what time)?
14. Do we need a grievance officer or contact before the pilot, and what must the shop display?

## 4. What we would like back

- A short written opinion answering §3, with what must be done **before the pilot**, **before 13 May 2027**, and **before going beyond one shop**.
- A reviewed consent and notice text for (a) the face scan, (b) the body photo, (c) the evaluation study.
- A DPA template we can give each shop.
- A quote and timeline for the above.

## 5. Finding a reviewer (ideas for the owners, nothing contacted)

- A technology / data-protection lawyer or firm with DPDP Act 2023 and DPDP Rules 2025 work, ideally Gujarat-based or familiar with retail.
- Ask for a fixed fee for a one-time review (MASTER_PLAN budgets "a one-time DPDP legal review").
- Before sending §2, decide whether the reviewer signs an NDA.
