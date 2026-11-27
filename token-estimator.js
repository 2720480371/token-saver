const cjkCharacters = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const wordPattern = /[\p{L}\p{N}]+/gu;

export function estimateTokens(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const cjkCount = trimmed.match(cjkCharacters)?.length ?? 0;
  const otherText = trimmed.replace(cjkCharacters, " ").trim();
  const characterEstimate = (Array.from(trimmed).length - cjkCount) / 4;
  const wordEstimate = (otherText.match(wordPattern)?.length ?? 0) * 1.3;
  const blendedEstimate = Math.max(characterEstimate * 0.65 + wordEstimate * 0.35, characterEstimate * 0.85);

  return Math.max(1, Math.round(cjkCount + blendedEstimate));
}
