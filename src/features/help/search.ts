import type { HelpTopic } from "@/features/help/types"
import { helpSections, helpTopics } from "@/features/help/content"

/** Previous/Next follow the table of contents, not a leftover topic at the end of the file. */
const orderedHelpTopics = helpSections.flatMap((section) => section.topics)

/** Lower-case haystack so staff can search by screen name, role, or step. */
function topicHaystack(topic: HelpTopic) {
  const blockText = topic.blocks
    .map((block) => {
      if (block.type === "table") {
        return [...block.headers, ...block.rows.flat()].join(" ")
      }
      if (block.type === "steps" || block.type === "list") {
        return block.items.join(" ")
      }
      if (block.type === "open") return `${block.label} ${block.to}`
      return block.text
    })
    .join(" ")
  return [topic.title, topic.section, topic.summary, topic.keywords.join(" "), blockText]
    .join(" ")
    .toLowerCase()
}

/** Empty query returns every topic, in manual order. */
export function searchHelpTopics(query: string, topics: HelpTopic[] = helpTopics) {
  const needle = query.trim().toLowerCase()
  if (!needle) return topics
  return topics.filter((topic) => topicHaystack(topic).includes(needle))
}

export function helpTopicById(topicId: string | undefined) {
  if (!topicId) return orderedHelpTopics[0]
  return orderedHelpTopics.find((topic) => topic.id === topicId) ?? null
}

export function adjacentHelpTopics(topicId: string) {
  const index = orderedHelpTopics.findIndex((topic) => topic.id === topicId)
  if (index < 0) return { previous: null, next: null }
  return {
    previous: orderedHelpTopics[index - 1] ?? null,
    next: orderedHelpTopics[index + 1] ?? null,
  }
}
