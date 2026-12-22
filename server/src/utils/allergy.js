// Deliberately broad: a false alarm costs a quick check, a missed allergy can hurt someone.
const ALLERGY_PATTERN =
  /allerg|anaphyl|epi-?\s?pen|intoleran|c(o)?eliac|एलर्जी|ऍलर्जी|ॲलर्जी|अॅलर्जी|alergi|elarji/iu;
const NEGATED_PATTERN = /\b(no|not|without)\s+(any\s+|known\s+)*(food\s+)?allerg(y|ies|ic)\b/giu;

export function mentionsAllergy(text) {
  const cleaned = String(text || '').replace(NEGATED_PATTERN, ' ');
  return ALLERGY_PATTERN.test(cleaned);
}
