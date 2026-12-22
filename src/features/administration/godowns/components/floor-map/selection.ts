/** What the floor map currently has selected. Presentation only. */
export type FloorSelection =
  | { kind: "crate"; code: string }
  | { kind: "zone"; key: string }
  | { kind: "shelf"; code: string }
  | { kind: "rack" }
  | null

export type FloorFilter = "all" | "stock" | "empty"
