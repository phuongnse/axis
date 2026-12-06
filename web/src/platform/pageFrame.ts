const frames: HTMLElement[] = []
const followers = new Set<(frame: HTMLElement | null) => void>()

/**
 * The shell's page frame, `[data-shell-scroll]`, registers itself here through its `ref`, so `PageScroll` finds the
 * frame when it draws, which the shell does late or again between some routes, see docs/reference/frontend.md#routing.
 */
export function attachPageFrame(element: HTMLElement | null) {
  if (element === null) {
    return undefined
  }
  frames.push(element)
  followers.forEach((follower) => follower(element))
  return () => {
    frames.splice(frames.indexOf(element), 1)
    followers.forEach((follower) => follower(frames.at(-1) ?? null))
  }
}

/** The frame that drew last and is still there, or `null` while the shell draws none. */
export function currentPageFrame() {
  return frames.at(-1) ?? null
}

/** Calls `follower` with the frame each time it appears or goes. Returns the call that stops it. */
export function followPageFrame(follower: (frame: HTMLElement | null) => void) {
  followers.add(follower)
  return () => {
    followers.delete(follower)
  }
}
