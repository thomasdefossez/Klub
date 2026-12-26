import test from "node:test";
import assert from "node:assert/strict";
import { applyToStripe } from "../src/lib/subscription-status.ts";

// Faux Stripe : garde les appels qui modifient quelque chose
function fake(sub) {
  const calls = [];
  const on = { stripeAccount: "acct_media" };
  const log = (name) => async (id, params, opt) => { assert.deepEqual(opt, on); calls.push([name, id, params]); return {}; };
  return {
    calls,
    stripe: {
      subscriptions: { retrieve: async (_id, _p, opt) => { assert.deepEqual(opt, on); return { status: "active", cancel_at_period_end: false, pause_collection: null, schedule: null, ...sub }; }, update: log("update"), cancel: log("cancel") },
      subscriptionSchedules: { release: log("release") },
    },
  };
}
const run = async (sub, wanted) => { const f = fake(sub); return { result: await applyToStripe(f.stripe, "acct_media", "sub_1", wanted), calls: f.calls }; };

test("résilier : la période payée va à son terme, les prélèvements s'arrêtent", async () => {
  assert.deepEqual(await run({}, "cancelled"), { result: { status: "active", cancelAtEnd: true }, calls: [["update", "sub_1", { cancel_at_period_end: true }]] });
  assert.deepEqual((await run({ cancel_at_period_end: true }, "cancelled")).calls, []);
});

test("résilier : un changement de formule programmé est d'abord abandonné", async () => {
  const { calls } = await run({ schedule: { id: "sched_1", status: "active" } }, "cancelled");
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [["release", "sched_1"], ["update", "sub_1"]]);
});

test("résilier : arrêt immédiat si l'accès est déjà coupé", async () => {
  for (const sub of [{ status: "unpaid" }, { pause_collection: { behavior: "void" } }, { status: "incomplete" }]) {
    assert.deepEqual(await run(sub, "cancelled"), { result: { status: "cancelled", cancelAtEnd: false }, calls: [["cancel", "sub_1", {}]] });
  }
});

test("suspendre arrête les prélèvements, réactiver les reprend", async () => {
  assert.deepEqual(await run({}, "paused"), { result: { status: "paused", cancelAtEnd: false }, calls: [["update", "sub_1", { pause_collection: { behavior: "void" } }]] });
  assert.deepEqual(await run({ pause_collection: { behavior: "void" } }, "active"), { result: { status: "active", cancelAtEnd: false }, calls: [["update", "sub_1", { pause_collection: "" }]] });
});

test("réactiver un suspendu qui avait résilié ne relance pas ses prélèvements", async () => {
  assert.deepEqual(await run({ pause_collection: { behavior: "void" }, cancel_at_period_end: true }, "active"), { result: { status: "active", cancelAtEnd: true }, calls: [["update", "sub_1", { pause_collection: "" }]] });
});

test("un abonnement fini ou impayé ne se rouvre pas", async () => {
  for (const status of ["canceled", "incomplete_expired", "unpaid", "incomplete"]) assert.deepEqual(await run({ status }, "active"), { result: "ended", calls: [] });
});
