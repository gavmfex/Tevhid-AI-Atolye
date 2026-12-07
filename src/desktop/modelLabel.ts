/** Short model names for tracking summaries and sub-agent rows. */
export function modelLabel(id?: string | null): string {
  const value = id?.trim() || ''
  if (!value || /^(auto|inherit|default)$/i.test(value)) return ''

  const familyPattern = /^(?:claude[- ](?:\d+-\d+-)?|gpt[- ]\d+(?:\.\d+)?[- ])?(astra|sol|luna|opus|sonnet|haiku|fable)(?=$|[-\s([])/i
  const family = familyPattern.exec(value)?.[1]
  return family ? family[0].toUpperCase() + family.slice(1).toLowerCase() : value
}
