import test from "node:test";
import * as writer from "../src/index.js";
import { checkReceiptReplay } from "./helpers/receipt-replay.js";

test("resume and revalidation agree on receipt version, integrity and environment without rewriting evidence", async () => {
  await checkReceiptReplay(writer);
});
