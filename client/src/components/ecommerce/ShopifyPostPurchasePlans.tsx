import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { JOURNEY_POLICY, POST_PURCHASE_JOURNEYS, readPostPurchasePlans, type PostPurchasePlans, type PostPurchaseJourney } from "@shared/postPurchase";

type MessageTemplate = { id: string; name: string; language: string | null; status: string; category: string; twilioSid: string; templateType: string | null; headerType: string | null; bodyText: string | null; buttons: unknown; carouselCards: unknown };
type TemplateBindings = Partial<Record<PostPurchaseJourney, string>>;

export type PostPurchaseActivationState={canActivate:boolean;merchantEnabled:boolean;deliveryEnabled?:boolean;blockers:string[]};

const copy = {
  en: {
    sendingOff: "Automatic sending is disabled.", sendingOn: "Journey delivery is enabled for eligible customers with consent.",
    activate: "Enable journeys", pauseDelivery: "Pause journeys", activationSaved: "Journey preference saved",
    title: "Choose customer journeys", delay: "Delay (minutes)", delayInvalid: "Enter a whole number from 0 to 259,200 minutes.", choose: "Include in plan", save: "Save plan",
    saved: "Plan saved", error: "Could not save. Refresh and retry.", preview: "Message example",
    notice: "Examples only; these are not approved templates.",
    readiness: "Before activation: verified Shopify customer and WhatsApp identity, separate consent for each journey, no STOP or deletion, current order status, approved matching templates and duplicate protection.",
    blocked: "Activation unavailable: setup and operator release are required.",
    pause: "Uncheck a journey and save to pause its plan.", utility: "Approved utility template required",
    marketing: "Approved marketing template and separate marketing consent required",
    chooseMessage: "Choose approved message", noMessage: "Not selected — message disabled", saveMessage: "Save message", savedMessage: "Message saved and verified", savingMessage: "Saving message selection…", retryMessage: "Retry saving", messageError: "Message selection was not saved. Retry before leaving this page.", editMessage: "Open WhatsApp Library", messageHint: "Use automatic message setup above to submit, sync and assign compatible messages. You can also select an existing approved message here. Selection does not enable customer sending.", noApproved: "No compatible approved text templates found.",
    labels: ["Order confirmation", "Shipping update", "Cancellation", "Review request", "Repeat-purchase offer", "Customer win-back"],
    examples: ["We received your order.", "Your order has been fulfilled.", "Your order was cancelled.", "Would you like to review your purchase?", "Ready for another purchase?", "We would love to welcome you back."],
  },
  es: {
    sendingOff: "El envío automático está desactivado.", sendingOn: "El envío está activado para clientes elegibles con consentimiento.",
    activate: "Activar recorridos", pauseDelivery: "Pausar recorridos", activationSaved: "Preferencia guardada",
    title: "Elige recorridos para clientes", delay: "Espera (minutos)", delayInvalid: "Introduce un número entero de 0 a 259.200 minutos.", choose: "Incluir en el plan", save: "Guardar plan",
    saved: "Plan guardado", error: "No se pudo guardar. Actualiza y reintenta.", preview: "Ejemplo de mensaje",
    notice: "Solo ejemplos; no son plantillas aprobadas.",
    readiness: "Antes de activar: identidad Shopify y WhatsApp verificada, consentimiento por recorrido, sin STOP ni eliminación, estado actual del pedido, plantillas aprobadas y protección contra duplicados.",
    blocked: "Activación no disponible: se requieren configuración y autorización del operador.",
    pause: "Desmarca un recorrido y guarda para pausar su plan.", utility: "Requiere plantilla de utilidad aprobada",
    marketing: "Requiere plantilla de marketing aprobada y consentimiento de marketing separado",
    chooseMessage: "Elegir mensaje aprobado", noMessage: "Sin seleccionar — envío desactivado", saveMessage: "Guardar mensaje", savedMessage: "Mensaje guardado y verificado", savingMessage: "Guardando selección de mensaje…", retryMessage: "Reintentar guardado", messageError: "La selección no se guardó. Reintenta antes de salir de esta página.", editMessage: "Abrir biblioteca de WhatsApp", messageHint: "Usa la configuración automática para enviar a revisión, sincronizar y asignar mensajes compatibles. También puedes elegir aquí un mensaje ya aprobado. Seleccionarlo no activa el envío.", noApproved: "No hay plantillas de texto aprobadas compatibles.",
    labels: ["Confirmación de pedido", "Actualización de envío", "Cancelación", "Solicitud de reseña", "Oferta de nueva compra", "Recuperación de clientes"],
    examples: ["Recibimos tu pedido.", "Tu pedido ha sido preparado.", "Tu pedido fue cancelado.", "¿Quieres dejar una reseña de tu compra?", "¿Listo para otra compra?", "Nos encantaría volver a recibirte."],
  },
  he: {
    sendingOff: "שליחה אוטומטית מושבתת.", sendingOn: "שליחת המסעות פעילה ללקוחות זכאים שנתנו הסכמה.",
    activate: "הפעלת מסעות", pauseDelivery: "השהיית מסעות", activationSaved: "ההעדפה נשמרה",
    title: "בחירת מסעות לקוח", delay: "השהיה (דקות)", delayInvalid: "יש להזין מספר שלם בין 0 ל-259,200 דקות.", choose: "כלול בתוכנית", save: "שמירת תוכנית",
    saved: "התוכנית נשמרה", error: "השמירה נכשלה. יש לרענן ולנסות שוב.", preview: "דוגמת הודעה",
    notice: "דוגמאות בלבד; אלו אינן תבניות מאושרות.",
    readiness: "לפני הפעלה: אימות זהות לקוח Shopify ו־WhatsApp, הסכמה נפרדת לכל מסע, ללא STOP או מחיקה, מצב הזמנה עדכני, תבניות מאושרות ומניעת כפילויות.",
    blocked: "הפעלה אינה זמינה: נדרשים השלמת ההגדרה ואישור מפעיל.",
    pause: "להשהיית תוכנית מסע, יש לבטל את הסימון ולשמור.", utility: "נדרשת תבנית שירות מאושרת",
    marketing: "נדרשות תבנית שיווק מאושרת והסכמה נפרדת לשיווק",
    chooseMessage: "בחירת הודעה מאושרת", noMessage: "לא נבחרה הודעה — שליחה מושבתת", saveMessage: "שמירת הודעה", savedMessage: "ההודעה נשמרה ואומתה", savingMessage: "שומר את בחירת ההודעה…", retryMessage: "נסה לשמור שוב", messageError: "בחירת ההודעה לא נשמרה. יש לנסות שוב לפני היציאה מהדף.", editMessage: "פתיחת ספריית WhatsApp", messageHint: "משתמשים בהגדרה האוטומטית להגשה לבדיקה, סנכרון ושיוך של הודעות מתאימות. אפשר גם לבחור כאן הודעה שכבר אושרה. הבחירה לא מפעילה שליחה.", noApproved: "לא נמצאו תבניות טקסט מאושרות מתאימות.",
    labels: ["אישור הזמנה", "עדכון משלוח", "ביטול הזמנה", "בקשת חוות דעת", "הצעה לרכישה חוזרת", "החזרת לקוחות"],
    examples: ["קיבלנו את ההזמנה שלך.", "ההזמנה שלך טופלה.", "ההזמנה שלך בוטלה.", "רוצה לכתוב חוות דעת על הרכישה?", "מוכנים לרכישה נוספת?", "נשמח לראות אותך שוב."],
  },
} as const;

/** Mounted only inside the existing authenticated, connected pilot preview. */
export function ShopifyPostPurchasePlans({ plans, bindings, locale, onSaved, activation }: {
  activation?:PostPurchaseActivationState; plans: PostPurchasePlans | undefined; bindings?: TemplateBindings; locale: string; onSaved: () => Promise<unknown>;
}) {
  const lang = locale.split("-")[0];
  const t = copy[lang as keyof typeof copy] ?? copy.en;
  const { user, sessionAligned } = useAuth();
  const [activationState,setActivationState]=useState<'idle'|'saving'|'saved'|'error'>('idle');
  async function updateActivation(){
    if(!activation?.merchantEnabled&&!activation?.canActivate)return;
    setActivationState('saving');
    try{
      const response=await fetch('/api/shopify/ecommerce/post-purchase-activation',{
        method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'set_post_purchase_delivery',enabled:!activation.merchantEnabled}),
      });
      if(!response.ok)throw Error('activation_unavailable');
      await onSaved();setActivationState('saved');
    }catch{setActivationState('error');}
  }
  // Reuse the existing account-owned message library; no new Meta sync or template creation.
  const library = useQuery<MessageTemplate[]>({
    queryKey: withUserQueryScope(["/api/templates"], user?.id),
    enabled: !!user?.id && sessionAligned,
    retry: false,
    queryFn: async () => {
      const response = await fetch("/api/templates", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("template_library_unavailable");
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) throw new Error("template_library_invalid");
      return rows as MessageTemplate[];
    },
  });
  const templates = Array.isArray(library.data) ? library.data : [];
  return <section dir={lang === "he" ? "rtl" : "ltr"} lang={locale} data-testid="post-purchase-plans" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
    <h3 className="text-base font-semibold text-slate-950">{t.title}</h3>
    <p className="text-sm text-slate-600">{t.pause}</p>
    <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 sm:p-4">
      {POST_PURCHASE_JOURNEYS.map((journey, index) => <PlanRow key={journey}
        journey={journey} initial={plans?.[journey] ?? readPostPurchasePlans(null)[journey]}
        label={t.labels[index]} example={t.examples[index]} t={t} onSaved={onSaved}
        templates={templates} initialTemplateId={bindings?.[journey] ?? ""}/>)}
    </div>
    <p className="text-sm text-slate-600">{t.readiness}</p>
    {!activation?.canActivate&&<p role="status" className="text-sm text-amber-800">{t.blocked}</p>}
    <button type="button" data-testid="post-purchase-activation" className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
      disabled={!sessionAligned||activationState==='saving'||(!activation?.merchantEnabled&&!activation?.canActivate)}
      onClick={()=>void updateActivation()}>{activation?.merchantEnabled?t.pauseDelivery:t.activate}</button>
    {activationState==='saved'&&<p role="status" className="text-xs">{t.activationSaved}</p>}
    {activationState==='error'&&<p role="alert" className="text-xs text-red-700">{t.error}</p>}
    <p role="status" data-testid="post-purchase-delivery-status" className="text-sm text-slate-600">{activation?.deliveryEnabled===true?t.sendingOn:t.sendingOff}</p>
    <p className="text-xs text-slate-600">{t.notice}</p>
  </section>;
}

function PlanRow({ journey, initial, label, example, t, onSaved, templates, initialTemplateId }: {
  journey: PostPurchaseJourney; initial: PostPurchasePlans[PostPurchaseJourney];
  label: string; example: string; t: typeof copy[keyof typeof copy]; onSaved: () => Promise<unknown>;
  templates: MessageTemplate[]; initialTemplateId: string;
}) {
  const [selected, setSelected] = useState(initial.selected);
  const [delay, setDelay] = useState(String(initial.delayMinutes));
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [selectedTemplate, setSelectedTemplate] = useState(initialTemplateId);
  const [messageStatus, setMessageStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Background approval/binding can update props without remounting the form.
  // Keep an in-progress or failed manual edit available for the merchant to retry.
  useEffect(() => {
    if (messageStatus === "idle" || messageStatus === "saved") setSelectedTemplate(initialTemplateId);
  }, [initialTemplateId, messageStatus]);
  const approved = templates.filter(template =>
    template.id && template.twilioSid?.startsWith("meta_") &&
    template.status?.toLowerCase() === "approved" &&
    template.category?.toUpperCase() === JOURNEY_POLICY[journey].category &&
    template.bodyText && template.bodyText.length <= 4096 &&
    !/\{\{(?!1\}\})/.test(template.bodyText) &&
    (!template.templateType || template.templateType.toLowerCase() === "text") &&
    (!template.headerType || template.headerType.toLowerCase() === "none") &&
    (!template.buttons || (Array.isArray(template.buttons) && template.buttons.length === 0)) &&
    (!template.carouselCards || (Array.isArray(template.carouselCards) && template.carouselCards.length === 0)));
  const currentTemplate = approved.find(template => template.id === selectedTemplate);
  // Changing a selection saves immediately. The existing backend still validates
  // tenant ownership and the approved Meta template without enabling any sends.
  async function saveTemplate(templateId: string) {
    setMessageStatus("saving");
    try {
      const response = await fetch("/api/shopify/ecommerce/workflow-draft", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_post_purchase_template", journey, templateId: templateId || null }),
      });
      if (!response.ok) throw Error("binding_save_failed");
      const result = await response.json() as {
        ok?: boolean; messagingEnabled?: boolean; workflowActive?: boolean;
        activationEligible?: boolean; postPurchaseTemplates?: TemplateBindings;
      };
      if (result.ok !== true || result.messagingEnabled !== false || result.workflowActive !== false ||
          result.activationEligible !== false || result.postPurchaseTemplates?.[journey] !== (templateId || undefined))
        throw Error("binding_save_unexpected_response");

      // Independently read the committed value. An optimistic selected option,
      // or just HTTP 200, must never be displayed as a successful saved binding.
      await onSaved();
      const check = await fetch("/api/shopify/ecommerce/event-inbox-preview", {
        credentials: "include", cache: "no-store",
      });
      if (!check.ok) throw Error("binding_readback_unavailable");
      const state = await check.json() as { ok?: boolean; postPurchaseTemplates?: TemplateBindings };
      if (state.ok !== true || state.postPurchaseTemplates?.[journey] !== (templateId || undefined))
        throw Error("binding_not_persisted");
      setMessageStatus("saved");
    } catch { setMessageStatus("error"); }
  }
  const valid = delay.trim() !== "" && Number.isInteger(Number(delay)) && Number(delay) >= 0 && Number(delay) <= 259200;
  async function save() {
    setStatus("saving");
    try {
      const response = await fetch("/api/shopify/ecommerce/workflow-draft", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_post_purchase_plan", journey, plan: { selected, delayMinutes: Number(delay) } }),
      });
      if (!response.ok) throw Error("save_failed");
      const result = await response.json();
      if (result.ok !== true || result.messagingEnabled !== false || result.workflowActive !== false ||
          result.activationEligible !== false) throw Error("unexpected_activation");
      await onSaved();
      setStatus("saved");
    } catch { setStatus("error"); }
  }
  return <form className={`min-w-0 space-y-3 rounded-xl border p-4 shadow-sm transition-colors ${selected ? 'border-blue-300 bg-blue-50/80' : 'border-slate-300 bg-white'}`} onSubmit={e => { e.preventDefault(); if (valid && status !== "saving") void save(); }}>
    <h4 className="text-sm font-semibold text-slate-950">{label}</h4>
    <label className="flex items-center gap-2 text-sm font-medium text-slate-800"><input type="checkbox" checked={selected} disabled={status === "saving"}
      onChange={e => { setSelected(e.target.checked); setStatus("idle"); }}/>{t.choose}</label>
    <label className="block text-sm">{t.delay}<input className="ms-2 w-28 rounded-md border border-slate-300 bg-white px-2 py-1.5" type="number" aria-invalid={!valid}
      min={0} max={259200} step={1} value={delay} disabled={status === "saving"}
      onChange={e => { setDelay(e.target.value); setStatus("idle"); }}/></label>
    {!valid && <p role="alert" className="text-xs text-red-700">{t.delayInvalid}</p>}
    <p className="text-xs text-slate-600">{JOURNEY_POLICY[journey].category === "UTILITY" ? t.utility : t.marketing}</p>
    <details className="rounded-lg border border-slate-200 bg-white/85 p-3 text-sm"><summary className="cursor-pointer font-medium text-slate-700">{t.preview}</summary><p className="mt-2 text-slate-600">{example}</p></details>
    <div className="space-y-3 rounded-lg border border-blue-200 bg-white p-3 shadow-sm" data-testid={`post-purchase-message-${journey}`}>
      <label className="block text-sm font-medium">{t.chooseMessage}
        <select aria-label={t.chooseMessage} className="mt-2 w-full rounded-md border border-slate-300 bg-white p-2 text-sm"
          value={selectedTemplate} disabled={messageStatus === "saving"}
          onChange={e => { const nextTemplateId = e.target.value; setSelectedTemplate(nextTemplateId); void saveTemplate(nextTemplateId); }}>
          <option value="">{t.noMessage}</option>
          {approved.map(template => <option key={template.id} value={template.id}>
            {template.name} ({template.language || "en"})
          </option>)}
        </select>
      </label>
      {currentTemplate && <p dir="auto" className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">{currentTemplate.bodyText}</p>}
      {approved.length === 0 && <p className="text-xs text-slate-600">{t.noApproved}</p>}
      <a href="/app/templates?tab=templates" className="inline-block text-xs text-blue-700 underline">{t.editMessage}</a>
      <p className="text-xs text-slate-500">{t.messageHint}</p>
      {messageStatus === "saving" && <p role="status" className="text-xs text-slate-600">{t.savingMessage}</p>}
      {messageStatus === "saved" && <p role="status" className="text-xs text-green-700">{t.savedMessage}</p>}
      {messageStatus === "error" && <div role="alert" className="space-y-1 text-xs text-red-700">
        <p>{t.messageError}</p>
        <button type="button" className="rounded border border-red-300 px-2 py-1 text-red-700"
          onClick={() => void saveTemplate(selectedTemplate)}>{t.retryMessage}</button>
      </div>}
    </div>
    <button type="submit" disabled={!valid || status === "saving"} className="rounded-md border border-blue-200 bg-white px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50">{t.save}</button>
    {status === "saved" && <p role="status" className="text-xs">{t.saved}</p>}
    {status === "error" && <p role="alert" className="text-xs text-red-700">{t.error}</p>}
  </form>;
}
