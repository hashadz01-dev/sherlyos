import { describe, expect, it } from "vitest"
import { scrollNearestIn } from "@/lib/dom/scroll-nearest"
import { pageEnterKey } from "@/lib/routing/page-enter-key"

function box(top: number, bottom: number) {
  return {
    top,
    bottom,
    left: 0,
    right: 100,
    width: 100,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON() {
      return {}
    },
  } as DOMRect
}

describe("scrollNearestIn", () => {
  it("moves only the given scroller when the item sits below the fold", () => {
    const scroller = document.createElement("div")
    const item = document.createElement("a")
    scroller.scrollTop = 40
    scroller.getBoundingClientRect = () => box(0, 200)
    item.getBoundingClientRect = () => box(240, 280)

    scrollNearestIn(scroller, item)

    expect(scroller.scrollTop).toBe(120)
  })

  it("leaves the scroller alone when the item is already visible", () => {
    const scroller = document.createElement("div")
    const item = document.createElement("a")
    scroller.scrollTop = 40
    scroller.getBoundingClientRect = () => box(0, 200)
    item.getBoundingClientRect = () => box(20, 60)

    scrollNearestIn(scroller, item)

    expect(scroller.scrollTop).toBe(40)
  })
})

describe("pageEnterKey", () => {
  it("keeps help chapters on one mounted page", () => {
    expect(pageEnterKey("/guide")).toBe("/guide")
    expect(pageEnterKey("/guide/receiving-record")).toBe("/guide")
    expect(pageEnterKey("/inventory")).toBe("/inventory")
  })
})
