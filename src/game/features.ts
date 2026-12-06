export const FEATURE_FLAGS = ["scene", "campaign_v2", "relationships", "party"] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

export const LEGACY_POLICY = Object.freeze({
  playable: true,
  rewards: false,
  verified_scores: false,
  provisional_visible: true,
});

export function normalizeFeatures(raw: unknown): Record<FeatureFlag, boolean> {
  const src = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag, src[flag] === true])) as Record<FeatureFlag, boolean>;
}

export function featureEnabled(settings: unknown, flag: FeatureFlag): boolean {
  const src = settings && typeof settings === "object" ? settings as Record<string, any> : {};
  return src.features?.[flag] === true;
}
