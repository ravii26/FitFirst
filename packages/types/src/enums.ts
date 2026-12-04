/**
 * The fixed value lists, one copy for every app (S7-02, DEC-52).
 *
 * The database (`backend/prisma/schema.prisma`) is the source of truth. These
 * lists must match it exactly and in the same order; the backend's test
 * `src/sharedTypes.test.ts` fails if Prisma and this file disagree.
 */

export const CATEGORIES = [
  "KURTA", "SAREE", "SALWAR_KAMEEZ", "LEHENGA", "SHERWANI", "DHOTI", "DUPATTA",
  "SHIRT", "TROUSERS", "JEANS", "DRESS", "SKIRT", "JACKET",
  "KIDS_KURTA", "KIDS_SHIRT", "KIDS_TROUSERS", "KIDS_DRESS", "ACCESSORIES",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const COLOR_FAMILIES = [
  "WHITE", "CREAM_IVORY", "LIGHT_PASTELS", "WARM_EARTH",
  "BRIGHT_WARM", "BRIGHT_COOL", "DARK_NEUTRAL", "JEWEL_TONES", "MULTICOLOR",
] as const;
export type ColorFamily = (typeof COLOR_FAMILIES)[number];

export const PATTERNS = [
  "SOLID", "STRIPES", "CHECKS", "FLORAL", "GEOMETRIC",
  "PAISLEY", "EMBROIDERED", "BLOCK_PRINT", "ABSTRACT", "ANIMAL_PRINT",
] as const;
export type Pattern = (typeof PATTERNS)[number];

export const FIT_TYPES = [
  "SLIM", "REGULAR", "RELAXED_LOOSE", "FLARED_ANARKALI",
  "STRAIGHT_CUT", "A_LINE", "WRAPAROUND", "TAILORED_STRUCTURED",
] as const;
export type FitType = (typeof FIT_TYPES)[number];

export const GENDERS = ["MEN", "WOMEN", "KIDS", "UNISEX"] as const;
export type Gender = (typeof GENDERS)[number];

/** The four answer buckets sessions and scoring use today (DEC-24 labels them "Tone 1" … "Tone 4"). */
export const SKIN_TONE_BUCKETS = ["FAIR", "WHEATISH", "MEDIUM", "DEEP"] as const;
export type SkinToneBucket = (typeof SKIN_TONE_BUCKETS)[number];

export const BODY_SHAPE_BUCKETS = ["RECTANGLE", "TRIANGLE", "INVERTED_T", "HOURGLASS"] as const;
export type BodyShapeBucket = (typeof BODY_SHAPE_BUCKETS)[number];
