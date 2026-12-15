const CURIOSITY_TRIGGERS = [
  'how',
  'why',
  'secret',
  'mistake',
  'truth',
  'tested',
  'actually',
  'finally',
  'stop',
  'best',
  'fast',
  'guide',
  'blueprint',
  'vs',
  '2026',
];

export interface TitleDiagnostic {
  length: number;
  optimalLength: boolean;
  hasNumber: boolean;
  hasTriggerWord: boolean;
  score: number;
}

export function evaluateYoutubeTitle(title: string): TitleDiagnostic {
  const trimmed = title.trim();
  const length = trimmed.length;
  const optimalLength = length >= 35 && length <= 65;
  const hasNumber = /\d+/.test(trimmed);
  const lower = trimmed.toLowerCase();
  const hasTriggerWord = CURIOSITY_TRIGGERS.some((w) => lower.includes(w));

  let score = 40;
  if (optimalLength) score += 25;
  else if (length >= 20 && length <= 75) score += 12;
  if (hasNumber) score += 15;
  if (hasTriggerWord) score += 20;

  return {
    length,
    optimalLength,
    hasNumber,
    hasTriggerWord,
    score: Math.min(100, score),
  };
}

export function buildYoutubeTagList(topic: string, extraTags: string[]): string[] {
  const cleaned = [topic, ...extraTags]
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 1 && t.length <= 45);
  return Array.from(new Set(cleaned)).slice(0, 20);
}
