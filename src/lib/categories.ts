export const CATEGORY_ICONS: Record<string, string> = {
  'image-gen': '\u{1F3A8}',
  'analytics': '\u{1F4CA}',
  'research': '\u{1F50D}',
  'lead-magnet': '\u{1F9F2}',
  'game': '\u{1F3AE}',
  'dev': '\u{1F6E0}\u{FE0F}',
  'task': '\u{1F3AF}',
}

// English labels; the UI passes them through t() for the Turkish names.
export const CATEGORY_LABELS: Record<string, string> = {
  'project': 'Project',
  'image-gen': 'Image generation',
  'analytics': 'Analytics',
  'research': 'Research',
  'lead-magnet': 'Lead magnet',
  'game': 'Game',
  'dev': 'Development',
  'task': 'Task',
  'other': 'Other',
}

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category.replace(/-/g, ' ')
}

export function categoryIcon(category: string): string {
  return CATEGORY_ICONS[category] ?? '\u{1F4C1}'
}
