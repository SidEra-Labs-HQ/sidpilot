const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, secretIn } = require("../app/commands");

const keys = [
  ["nvapi-" + "a1B2".repeat(10), "an NVIDIA API key"],
  ["AIza" + "x".repeat(35), "a Google API key"],
  ["sk-proj-" + "Q".repeat(30), "an API key"],
  ["ghp_" + "z".repeat(36), "a GitHub token"],
  ["AKIA" + "ABCDEFGHIJKLMNOP", "an AWS access key"],
  ["-----BEGIN RSA PRIVATE KEY-----", "a private key"],
  ["4111 1111 1111 1111", "a card number"],
];

for (const [text, kind] of keys) {
  test(`a model can't type ${kind}`, () => {
    assert.equal(secretIn("my key is " + text), kind);
    assert.throws(
      () => validate([{ action: "type", text: "x " + text }]),
      new RegExp("won’t type " + kind),
    );
  });
}

test("ordinary text, numbers and labels still pass", () => {
  for (const text of [
    "hello world",
    "Order 1234 5678",
    "4111 1111 1111 1112", // fails the card check digit
    "call 555-0100",
    "skeleton-key",
  ]) {
    assert.equal(secretIn(text), null, text);
    assert.doesNotThrow(() => validate([{ action: "type", text }]));
  }
});

test("a label showing a secret is refused too", () => {
  assert.throws(
    () =>
      validate([
        { action: "label", text: "AIza" + "x".repeat(35), x: 1, y: 1 },
      ]),
    /won’t type a Google API key/,
  );
});
