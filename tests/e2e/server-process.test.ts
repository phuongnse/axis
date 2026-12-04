import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { accepts, waitUntilServing } from "./server-process.ts";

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
