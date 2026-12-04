import net from 'node:net'

/** Whether a connection to the loopback `port` succeeds. */
export function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })
  })
}

/** The first of `ports` that refuses a connection, or undefined when every port accepts one. */
async function firstRefused(ports: number[]): Promise<number | undefined> {
  for (const port of ports) {
    if (!(await accepts(port))) return port
  }
  return undefined
}

/**
 * Waits until a started server is serving. Each round it checks, in order, that the server has not exited, that
 * `ready` is true and that every port of `ports` accepts a connection. It returns once all of these hold. It
 * throws when the server exits, and when `timeoutMs` passes first: naming a refused port when `ready` answered,
 * and otherwise that the server did not become ready. Every error ends with the server's `output`.
 */
export async function waitUntilServing(options: {
  name: string
  ready(): Promise<boolean>
  ports: number[]
  exitCode(): number | null | undefined
  output(): string
  timeoutMs: number
}): Promise<void> {
  const { name, ports, output } = options
  const seconds = options.timeoutMs / 1000
  const deadline = Date.now() + options.timeoutMs
  const failure = (reason: string) => new Error(`${reason} Server output:\n${output()}`)
  for (;;) {
    const code = options.exitCode()
    if (code !== undefined) throw failure(`${name} exited with code ${code} before it became ready.`)
    let refused: number | undefined
    if (await options.ready()) {
      refused = await firstRefused(ports)
      if (refused === undefined) return
    }
    if (Date.now() > deadline) {
      throw failure(
        refused === undefined
          ? `${name} did not become ready within ${seconds} seconds.`
          : `${name} answered ready, but port ${refused} refused connections for ${seconds} seconds.`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/**
 * Runs `start` on a port from `pickPort`. When the server fails because another process took that port first,
 * it runs `start` again on a new port, up to `attempts` runs in all. Any other error ends the call at once, and so
 * does the last failed run, whose error is thrown.
 */
export async function startOnFreePort<T>(
  pickPort: () => Promise<number>,
  start: (port: number) => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const port = await pickPort()
    try {
      return await start(port)
    } catch (error) {
      const taken = error instanceof Error && error.message.includes('address already in use')
      if (!taken || attempt >= attempts) throw error
    }
  }
}
