export interface SuggestionPreview {
  id: string;
  task: string;
  skills: { nodeId: string; description: string }[];
}

interface Inference {
  rationale: string;
  uncertainty: string;
}

export interface SkillRecommendation extends Inference {
  nodeId: string;
}

export interface InferredLink extends Inference {
  sourceId: string;
  targetId: string;
}

export interface Suggestions {
  recommendations: SkillRecommendation[];
  links: InferredLink[];
}
