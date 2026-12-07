import baseConfig from "./data/config.json";

export type CampaignAct = {
  id: number;
  order: number;
  name: string;
  stages: number[];
};

export type CampaignActV1 = {
  id: number | string;
  order?: number;
  name: string;
  hero_id?: string;
  stages?: number | number[];
};

type CampaignConfig = {
  campaign?: {
    acts?: CampaignAct[];
  };
  campaign_v1?: {
    acts?: CampaignActV1[];
  };
};

const BASE = baseConfig as CampaignConfig;

export function campaignActs(config: CampaignConfig = BASE): CampaignAct[] {
  const acts = config?.campaign?.acts;
  return Array.isArray(acts) ? acts : [];
}

export function campaignActsV1(config: CampaignConfig = BASE): CampaignActV1[] {
  const acts = config?.campaign_v1?.acts;
  return Array.isArray(acts) ? acts : [];
}

export function actForStage(stage: number, config: CampaignConfig = BASE): number {
  const n = Math.trunc(Number(stage));
  const acts = campaignActs(config);
  const act = acts.find((candidate) =>
    Array.isArray(candidate.stages) && candidate.stages.includes(n));
  return act ? Number(act.id) : Number(acts[0]?.id || 1);
}

export function firstStageOfAct(actId: number, config: CampaignConfig = BASE): number {
  const act = campaignActs(config).find((candidate) => Number(candidate.id) === Number(actId));
  return act && Array.isArray(act.stages) && act.stages.length ? Math.min(...act.stages) : 0;
}

export function lastStageOfAct(actId: number, config: CampaignConfig = BASE): number {
  const act = campaignActs(config).find((candidate) => Number(candidate.id) === Number(actId));
  return act && Array.isArray(act.stages) && act.stages.length ? Math.max(...act.stages) : 0;
}

export function finalCampaignStage(config: CampaignConfig = BASE): number {
  const stages = campaignActs(config).flatMap((act) => (Array.isArray(act.stages) ? act.stages : []));
  return stages.length ? Math.max(...stages) : 0;
}
