const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc } = require("firebase/firestore");

const PROJECT_ID = "sana-net-hotsopt";
const ADMIN_UID = "0pBbrIWNTSNLk0MpWSbJilYVJKD2";
const OTHER_UID = "ordinary-test-user";

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(join(__dirname, "../../firestore.rules"), "utf8")
    }
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "sanaNet/settings"), { seeded: true });
    await setDoc(doc(context.firestore(), "sanaNet/publicSettings"), { brand: "SANA NET" });
    await setDoc(doc(context.firestore(), "privateData/secret"), { value: "private" });
  });
});

describe("SANA NET Firestore security rules", () => {
  it("allows unauthenticated visitors to read public settings", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, "sanaNet/publicSettings")));
  });

  it("does not allow unauthenticated visitors to change public settings", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(db, "sanaNet/publicSettings"), { brand: "HACKED" }));
  });

  it("allows the configured administrator to read and write private SANA NET settings", async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(getDoc(doc(db, "sanaNet/settings")));
    await assertSucceeds(setDoc(doc(db, "sanaNet/settings"), { updated: true }));
  });

  it("blocks a normal signed-in user from private SANA NET settings", async () => {
    const db = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertFails(getDoc(doc(db, "sanaNet/settings")));
    await assertFails(setDoc(doc(db, "sanaNet/settings"), { hacked: true }));
  });

  it("blocks unauthenticated access to private settings and unrelated collections", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "sanaNet/settings")));
    await assertFails(getDoc(doc(db, "privateData/secret")));
  });
});
