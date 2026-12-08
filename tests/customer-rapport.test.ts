import { shopifyContactRedactionPatch } from "../shared/shopifyPrivacyRedaction";
import type { Contact } from "../shared/schema";
import test from "node:test";
import assert from "node:assert/strict";
import {
  addCustomerNameQuestion, addressCustomer, containsCustomerNameQuestion, customerNameQuestions,
  customerRapportPrompt, extractCustomerName, preferredCustomerName, validatedConversationalName,
} from "../shared/customerRapport";

test("extracts customer-authored introductions and corrections without changing the preferred spelling", () => {
  for (const [text, name] of [
    ["Hi! My name is John, and I need help with an order.", "John"],
    ["Hello, I'm John.", "John"],
    ["Me llamo María-José y quiero saber el precio.", "María-José"],
    ["שלום, קוראים לי שרה לוי. יש משלוחים?", "שרה לוי"],
  ]) {
    assert.equal(extractCustomerName(text, false)?.name, name);
  }
  assert.equal(extractCustomerName("Please call me J.", false), null);
  assert.deepEqual(extractCustomerName("Actually, my name is Johnny.", false),
    { name: "Johnny", correction: true, nameOnly: true });
  assert.equal(extractCustomerName("Llámame Mar.", false)?.correction, true);
  assert.equal(extractCustomerName("אפשר לקרוא לי דני", false)?.correction, true);
});

test("accepts short name replies only after the question and rejects unrelated or untrusted evidence", () => {
  for (const name of ["John", "Ana", "דני"]) {
    assert.equal(extractCustomerName(name, true)?.name, name);
    assert.equal(extractCustomerName(name, false), null);
  }
  for (const value of [
    "No thanks", "Shipping", "No", "Claro", "Por supuesto", "בטח", "¿Cuánto cuesta?", "לא", "+1 415 555 0199", "WhatsApp User",
    "My name is Acme Realty.", "Me llamo Grupo Norte.", "שמי חנות רות.",
    "I'm Interested.", "I'm looking for a house", "> My name is John.",
    "On Monday someone wrote:\nMy name is John.", "My name is Jo\u202ehn.",
  ]) {
    assert.equal(extractCustomerName(value, true), null, value);
  }
  assert.equal(validatedConversationalName("John Smith"), "John Smith");
  assert.equal(preferredCustomerName({ name: "Profile Label" }), null);
});

test("asks one localized rapport question only after the substantive answer and uses names sparingly", () => {
  for (const locale of ["en", "es", "he"] as const) {
    const unknown = { name: null, canAsk: true, recentlyAddressed: false };
    assert.equal(addCustomerNameQuestion("We can help.", unknown, locale), `We can help.\n\n${customerNameQuestions[locale]}`);
    assert.equal(containsCustomerNameQuestion(customerNameQuestions[locale]), true);
    assert.equal(addCustomerNameQuestion("Which size?", unknown, locale), "Which size?");
    assert.equal(addCustomerNameQuestion("We can help.", { ...unknown, canAsk: false }, locale), "We can help.");
  }
  const known = { name: "שרה", canAsk: false, recentlyAddressed: false };
  assert.equal(addressCustomer("הנה האפשרויות.", known), "שרה, הנה האפשרויות.");
  assert.equal(addressCustomer("הנה האפשרויות.", { ...known, recentlyAddressed: true }), "הנה האפשרויות.");
  assert.match(customerRapportPrompt(known), /שרה/);
  assert.doesNotMatch(customerRapportPrompt({ ...known, recentlyAddressed: true }), /שרה/);
});

test("Shopify redaction clears conversational name memory within its existing contact scope", () => {
  const shop = "example.myshopify.com";
  const contact = { source: "manual", customerNameMemory: { preferredName: "John", channel: "shopify" } } as Contact;
  assert.deepEqual(shopifyContactRedactionPatch(contact, shop).customerNameMemory, {});
  const independent = { ...contact, customerNameMemory: { preferredName: "John", channel: "whatsapp" } };
  assert.equal(shopifyContactRedactionPatch(independent, shop).customerNameMemory, undefined);
  assert.deepEqual(shopifyContactRedactionPatch({ ...independent, source: "shopify" }, shop).customerNameMemory, {});
});
