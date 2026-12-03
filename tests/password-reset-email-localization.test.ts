import assert from "node:assert/strict";
import test from "node:test";
import { renderPasswordResetEmail } from "../server/passwordResetEmailCopy";

test("password recovery uses saved recipient locale and preserves the token URL", () => {
  const url = "https://app.example.invalid/reset-password?token=synthetic-reset";
  for (const [language, dir, button] of [
    ["en", "ltr", "Reset My Password"],
    ["he", "rtl", "איפוס הסיסמה שלי"],
    ["es", "ltr", "Restablecer mi contraseña"],
  ]) {
    const email = renderPasswordResetEmail(url, language);
    assert.ok(email.html.includes(`<html lang="${language}" dir="${dir}"`));
    assert.ok(email.html.includes(button));
    assert.ok(email.html.includes(`href="${url}"`));
    assert.ok(email.html.includes("mailto:support@whachatcrm.com"));
  }
  assert.deepEqual(renderPasswordResetEmail(url, undefined), renderPasswordResetEmail(url, "en"));
});
