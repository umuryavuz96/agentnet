// The app's version is the repository's: the release tag, the update feed and the app all say the same.
import { expect, test } from "bun:test";
import root from "../../package.json";
import lock from "../package-lock.json";
import desktop from "../package.json";

test("the desktop app's version is the repository's", () => {
  expect([desktop.version, lock.version, lock.packages[""].version]).toEqual([root.version, root.version, root.version]);
});
