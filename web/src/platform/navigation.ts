/** Sends the browser to another address. It is a module of its own, so tests can mock it. */
export function assignLocation(url: string): void {
  window.location.assign(url)
}

/** Reloads the page, so it reads what changed on the server. It is a module of its own, so tests can mock it. */
export function reloadLocation(): void {
  window.location.reload()
}
