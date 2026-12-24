export interface ToolPage { slug: string; tool: string; group: string; name: string; accept: string; multiple?: boolean; film?: boolean; options?: Record<string, string | boolean>; title: string; description: string; lead: string; steps: [string, string][]; points: [string, string][]; faq: [string, string][]; related: string[] }
export const groups: { id: string; name: string }[];
export const pages: ToolPage[];
export const common: [string, string][];
