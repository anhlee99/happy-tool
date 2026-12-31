import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ManualInbox, ManualProvider } from "./manual.ts";

test("a stable empty response reports an error instead of hiding a pending request forever", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"studio-inbox-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const inbox = new ManualInbox(dir);
  const answer = new ManualProvider(inbox).complete({ purpose:"test", json:true, messages:[], model:"", signal:AbortSignal.timeout(4000) });
  const pending = inbox.pending()[0]!;
  assert.equal(inbox.answer(pending.id, "  "), false);
  fs.writeFileSync(pending.responseFile,"");
  await assert.rejects(answer,/trống/);
  assert.deepEqual(inbox.pending(),[]);
});
