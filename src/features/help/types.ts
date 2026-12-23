/**
 * Help-manual content shapes. Topics stay data so the /guide page can search,
 * print, and step through articles without embedding copy in the layout.
 */

export type HelpBlock =
  | { type: "p"; text: string }
  | { type: "h"; text: string }
  | { type: "steps"; items: string[] }
  | { type: "list"; items: string[] }
  | { type: "note"; text: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "open"; to: string; label: string }

export type HelpTopic = {
  id: string
  title: string
  /** Sidebar group, matching the four godown modules plus getting started. */
  section: string
  summary: string
  /** Extra words so search finds a topic even when the title does not. */
  keywords: string[]
  blocks: HelpBlock[]
}

export type HelpSection = {
  id: string
  title: string
  topics: HelpTopic[]
}
