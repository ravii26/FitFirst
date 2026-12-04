/**
 * The shared value lists in `@fitfirst/types` (S7-02, DEC-52) are written by
 * hand next to the database's enums. This test fails if they ever differ, so
 * a new category in `schema.prisma` cannot ship without the dashboard and
 * kiosk knowing it.
 */
import { describe, it, expect } from "vitest";
import { BodyShapeBucket, Category, ColorFamily, FitType, Gender, Pattern, SkinToneBucket } from "@prisma/client";
import {
  BODY_SHAPE_BUCKETS, CATEGORIES, COLOR_FAMILIES, ERROR_CODES, FIT_TYPES, GENDERS, PATTERNS, SKIN_TONE_BUCKETS,
} from "@fitfirst/types";
import { ErrorCode } from "./lib/errors";

describe("@fitfirst/types matches the database", () => {
  it.each([
    ["Category", Category, CATEGORIES],
    ["ColorFamily", ColorFamily, COLOR_FAMILIES],
    ["Pattern", Pattern, PATTERNS],
    ["FitType", FitType, FIT_TYPES],
    ["Gender", Gender, GENDERS],
    ["SkinToneBucket", SkinToneBucket, SKIN_TONE_BUCKETS],
    ["BodyShapeBucket", BodyShapeBucket, BODY_SHAPE_BUCKETS],
  ] as const)("%s: same values, same order", (_name, prismaEnum, shared) => {
    expect([...shared]).toEqual(Object.values(prismaEnum));
  });

  it("lists the same error codes as the backend", () => {
    expect([...ERROR_CODES].sort()).toEqual(Object.values(ErrorCode).sort());
  });
});
