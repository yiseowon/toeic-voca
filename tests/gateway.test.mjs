import assert from "node:assert/strict";
import test from "node:test";
import { passwordAllowed } from "../server/password.mjs";

test("accepts printable ASCII passwords of any length and rejects Korean", () => {
  assert.equal(passwordAllowed("a"), true);
  assert.equal(passwordAllowed("a!1"), true);
  assert.equal(passwordAllowed("한글1!"), false);
  assert.equal(passwordAllowed(""), false);
});
