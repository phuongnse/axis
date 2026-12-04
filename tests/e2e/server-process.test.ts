import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { accepts, startOnFreePort, waitUntilServing } from "./server-process.ts";

/** A loopback port that nothing listens on: a listener took it, then closed it. */
async function refusedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Listens on a loopback port for the length of `body`, and gives the port to it. */
async function withListener(body: (port: number) => Promise<void>): Promise<void> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await body((server.address() as net.AddressInfo).port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("a port with a listener accepts a connection, and a closed port does not", async () => {
  const closed = await refusedPort();
  assert.equal(await accepts(closed), false);
  await withListener(async (port) => {
    assert.equal(await accepts(port), true);
  });
});

test("a server that answers ready while a listed port refuses connections fails, naming the port and its output", async () => {
  const port = await refusedPort();
  await assert.rejects(
    waitUntilServing({
      name: "A server",
      ready: async () => true,
      ports: [port],
      exitCode: () => undefined,
      output: () => "server line",
      timeoutMs: 300,
    }),
    (error: Error) =>
      error.message.startsWith(`A server answered ready, but port ${port} refused connections`) &&
      error.message.endsWith("Server output:\nserver line"),
  );
});

test("a wait resolves once the server answers ready and every listed port accepts a connection", async () => {
  await withListener(async (port) => {
    await waitUntilServing({
      name: "A server",
      ready: async () => true,
      ports: [port],
      exitCode: () => undefined,
      output: () => "",
      timeoutMs: 1_000,
    });
  });
});

test("a server that has exited fails with its exit code and its output", async () => {
  await assert.rejects(
    waitUntilServing({
      name: "A server",
      ready: async () => false,
      ports: [],
      exitCode: () => 1,
      output: () => "boom",
      timeoutMs: 1_000,
    }),
    (error: Error) =>
      error.message.startsWith("A server exited with code 1 before it became ready.") &&
      error.message.endsWith("Server output:\nboom"),
  );
});

test("a server that never answers ready fails with the limit and its output", async () => {
  await assert.rejects(
    waitUntilServing({
      name: "A server",
      ready: async () => false,
      ports: [],
      exitCode: () => undefined,
      output: () => "still starting",
      timeoutMs: 300,
    }),
    (error: Error) =>
      error.message.startsWith("A server did not become ready within 0.3 seconds.") &&
      error.message.endsWith("Server output:\nstill starting"),
  );
});

/** The error that startServer throws when the server exits because another process took its port. */
function portTaken(port: number): Error {
  return new Error(
    `The server exited with code 1 before it became ready. Server output:\nFailed to bind to address http://127.0.0.1:${port}: address already in use.`,
  );
}

test("a start that finds its port taken runs again on the next port it picks", async () => {
  const picks = [1001, 1002];
  const started: number[] = [];
  const result = await startOnFreePort(
    async () => picks.shift() as number,
    async (port) => {
      started.push(port);
      if (port === 1001) throw portTaken(port);
      return port;
    },
  );
  assert.equal(result, 1002);
  assert.deepEqual(started, [1001, 1002]);
});

test("a start that fails for another reason is not run again", async () => {
  let picks = 0;
  await assert.rejects(
    startOnFreePort(
      async () => ++picks,
      async () => {
        throw new Error("boom");
      },
    ),
    /boom/,
  );
  assert.equal(picks, 1);
});

test("a port taken on every attempt fails after the last attempt", async () => {
  let starts = 0;
  await assert.rejects(
    startOnFreePort(
      async () => 2000,
      async (port) => {
        starts++;
        throw portTaken(port);
      },
      2,
    ),
    /address already in use/,
  );
  assert.equal(starts, 2);
});
