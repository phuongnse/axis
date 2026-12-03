import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findDirectClients } from "./check-test-object-store.mjs";

const script = fileURLToPath(new URL("./check-test-object-store.mjs", import.meta.url));

const ownClient = [
  "using var s3 = storage.NewClient();",
  "await s3.GetObjectAsync(b, k, t);",
].join("\n");

describe("findDirectClients", () => {
  test("refuses a test file that makes a client of a storage and calls it", () => {
    const found = findDirectClients([{ path: "tests/Axis.Integration.Tests/SomeTests.cs", text: ownClient }]);

    assert.deepEqual(found, ["tests/Axis.Integration.Tests/SomeTests.cs:1: using var s3 = storage.NewClient();"]);
  });

  test("refuses a test file that names an S3 client type", () => {
    const found = findDirectClients([
      { path: "tests/Axis.Server.Tests/A.cs", text: "private static Task Read(IAmazonS3 s3) => Task.CompletedTask;" },
      { path: "tests/Axis.Server.Tests/B.cs", text: "\n\nvar client = new AmazonS3Client(credentials, new AmazonS3Config());" },
    ]);

    assert.equal(found.length, 2);
    assert.match(found[0], /^tests\/Axis\.Server\.Tests\/A\.cs:1: /);
    assert.match(found[1], /^tests\/Axis\.Server\.Tests\/B\.cs:3: /);
  });

  test("allows the same text in the fixture", () => {
    const found = findDirectClients([{ path: "tests/Axis.Integration.Tests/MinioFixture.cs", text: ownClient + "\nIAmazonS3 client;" }]);

    assert.deepEqual(found, []);
  });

  test("allows a fake that throws an S3 exception, and a NewClient with no receiver or with arguments", () => {
    const found = findDirectClients([
      {
        path: "tests/Axis.Integration.Tests/TenantExportJobTests.cs",
        text: 'throw new AmazonS3Exception("x") { ErrorCode = "NoSuchBucket" };',
      },
      { path: "tests/Axis.Agent.Tests/AuthorMcpClientTests.cs", text: "var (client, tokens) = NewClient(handler);" },
    ]);

    assert.deepEqual(found, []);
  });

  test("ignores a file that is not C# or not under tests", () => {
    const found = findDirectClients([
      { path: "tests/e2e/notes.md", text: ownClient },
      { path: "src/Axis.Server/Storage.cs", text: ownClient },
    ]);

    assert.deepEqual(found, []);
  });
});

describe("the script", () => {
  test("passes on the repository's tests", () => {
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });

    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
  });
});
