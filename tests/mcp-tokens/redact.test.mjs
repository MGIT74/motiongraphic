// Tests purs : le code des animations de la bibliothèque est masqué pour les jetons utilisateurs.
import assert from "node:assert/strict";
import { isLibraryCode, redactLibraryCodes, LIBRARY_CODE_NOTICE } from "../../src/lib/studio/mcp-redact.ts";
import { NOTIFICATION_STACK_CODE } from "../../src/lib/studio/presets/notification-stack.ts";

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log("✅ " + name); };
const LIB = [NOTIFICATION_STACK_CODE];

ok("code de la bibliothèque reconnu tel quel", () => assert.equal(isLibraryCode(NOTIFICATION_STACK_CODE, LIB), true));
ok("variante retouchée (lignes ajoutées) reconnue", () => {
  const edited = NOTIFICATION_STACK_CODE.replace("renderAt", "// animation des icônes ajoutée par Claude\n    renderAt") + "\n// fin : quelques lignes en plus pour l'animation des icônes\n";
  assert.equal(isLibraryCode(edited, LIB), true);
});
ok("code écrit par l'utilisateur non masqué", () => {
  const own = "window.__MGS_TIMELINE__ = {\n  duration: 4,\n  renderAt(time, p) {\n    document.body.innerHTML = `<h1 style=\"color:#fff\">${(p.fields || {}).title || 'Bonjour le monde entier'}</h1>`;\n  }\n};";
  assert.equal(isLibraryCode(own, LIB), false);
});
ok("redactLibraryCodes ne masque que la bibliothèque", () => {
  const tl = { scenes: [], codes: { c0: "window.__MGS_TIMELINE__ = { duration: 2, renderAt() { document.body.textContent = 'animation personnelle du client'; } };", c1: NOTIFICATION_STACK_CODE } };
  const out = redactLibraryCodes(tl, LIB);
  assert.equal(out.codes.c0, tl.codes.c0);
  assert.equal(out.codes.c1, LIBRARY_CODE_NOTICE);
  assert.equal(tl.codes.c1, NOTIFICATION_STACK_CODE, "entrée non modifiée");
});
ok("timeline sans codes inchangée", () => {
  const tl = { scenes: [] };
  assert.equal(redactLibraryCodes(tl, LIB), tl);
});
console.log(`\n${n} tests OK`);
