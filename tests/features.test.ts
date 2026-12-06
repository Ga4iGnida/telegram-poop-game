import { describe, expect, it } from "vitest";
import { adminSettingsFromOverrides, buildGameConfig } from "../src/game/config";
import { FEATURE_FLAGS, LEGACY_POLICY, featureEnabled, normalizeFeatures } from "../src/game/features";

describe("feature flags and legacy policy", () => {
  it("defaults every feature off and exposes the legacy policy", () => {
    const settings = adminSettingsFromOverrides({});
    expect(settings.features).toEqual(Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag, false])));
    expect(settings.legacy_policy).toEqual(LEGACY_POLICY);
    for (const flag of FEATURE_FLAGS) expect(featureEnabled(settings, flag)).toBe(false);
  });

  it("enables only explicit boolean true", () => {
    const settings = adminSettingsFromOverrides({
      settings: {
        features: { scene: true, campaign_v2: "true", relationships: 1, party: false },
      },
    });
    expect(settings.features).toEqual({
      scene: true,
      campaign_v2: false,
      relationships: false,
      party: false,
    });
    expect(featureEnabled(settings, "scene")).toBe(true);
    expect(featureEnabled(settings, "party")).toBe(false);
    expect(normalizeFeatures(null)).toEqual({
      scene: false,
      campaign_v2: false,
      relationships: false,
      party: false,
    });
  });

  it("is exposed through the public config without activating a feature", () => {
    const empty = buildGameConfig({}, "");
    expect(empty.admin_settings.features).toEqual(Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag, false])));
    expect(empty.admin_settings.legacy_policy).toEqual(LEGACY_POLICY);

    const cfg = buildGameConfig({ settings: { features: { scene: true } } }, "");
    expect(cfg.admin_settings.features.scene).toBe(true);
    expect(cfg.admin_settings.features.campaign_v2).toBe(false);
    expect(cfg.admin_settings.legacy_policy).toEqual(LEGACY_POLICY);
  });
});
