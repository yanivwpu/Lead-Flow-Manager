import { BookOpen, Brain, Smartphone, Globe, Settings, Zap, Phone, Bell, Tag, Clock, Mail, Shield, CreditCard, HelpCircle, Users, FileText, Plug, MessageSquare } from "lucide-react";

export type HelpLanguage = "en" | "he" | "es";

export interface HelpArticle {
  id: string;
  title: string;
  content: string;
  category: string;
  icon: any;
  keywords: string[];
}

export interface HelpCategory {
  id: string;
  name: string;
  icon: any;
}

export const HELP_CATEGORIES: Record<HelpLanguage, HelpCategory[]> = {
  en: [
    { id: "start", name: "Getting Started", icon: BookOpen },
    { id: "ai", name: "AI Brain", icon: Brain },
    { id: "messaging", name: "Messaging", icon: MessageSquare },
    { id: "automation", name: "Automation", icon: Zap },
    { id: "integrations", name: "Integrations", icon: Plug },
    { id: "billing", name: "Billing", icon: CreditCard },
  ],
  he: [
    { id: "start", name: "תחילת עבודה", icon: BookOpen },
    { id: "ai", name: "AI Brain", icon: Brain },
    { id: "messaging", name: "הודעות", icon: MessageSquare },
    { id: "automation", name: "אוטומציה", icon: Zap },
    { id: "integrations", name: "אינטגרציות", icon: Plug },
    { id: "billing", name: "חיובים", icon: CreditCard },
  ],
  es: [
    { id: "start", name: "Primeros Pasos", icon: BookOpen },
    { id: "ai", name: "AI Brain", icon: Brain },
    { id: "messaging", name: "Mensajería", icon: MessageSquare },
    { id: "automation", name: "Automatización", icon: Zap },
    { id: "integrations", name: "Integraciones", icon: Plug },
    { id: "billing", name: "Facturación", icon: CreditCard },
  ],
};

export const HELP_UI_TRANSLATIONS: Record<HelpLanguage, {
  title: string;
  subtitle: string;
  searchPlaceholder: string;
  allCategories: string;
  noArticlesFound: string;
  noArticlesHint: string;
  backToHelpCenter: string;
  wasHelpful: string;
  yes: string;
  no: string;
  thankYou: string;
  tellUsMore: string;
  submitFeedback: string;
}> = {
  en: {
    title: "Help Center",
    subtitle: "Find answers and learn how to use WhachatCRM",
    searchPlaceholder: "Search for help articles...",
    allCategories: "All Categories",
    noArticlesFound: "No articles found",
    noArticlesHint: "Try a different search term or browse categories",
    backToHelpCenter: "Back to Help Center",
    wasHelpful: "Was this article helpful?",
    yes: "Yes",
    no: "No",
    thankYou: "Thank you for your feedback!",
    tellUsMore: "Tell us how we can improve this article",
    submitFeedback: "Submit Feedback",
  },
  he: {
    title: "מרכז העזרה",
    subtitle: "מצא תשובות ולמד כיצד להשתמש ב-WhachatCRM",
    searchPlaceholder: "חפש במאמרי עזרה...",
    allCategories: "כל הקטגוריות",
    noArticlesFound: "לא נמצאו מאמרים",
    noArticlesHint: "נסה מונח חיפוש אחר או עיין בקטגוריות",
    backToHelpCenter: "חזרה למרכז העזרה",
    wasHelpful: "האם מאמר זה היה מועיל?",
    yes: "כן",
    no: "לא",
    thankYou: "תודה על המשוב שלך!",
    tellUsMore: "ספר לנו כיצד נוכל לשפר מאמר זה",
    submitFeedback: "שלח משוב",
  },
  es: {
    title: "Centro de Ayuda",
    subtitle: "Encuentra respuestas y aprende a usar WhachatCRM",
    searchPlaceholder: "Buscar artículos de ayuda...",
    allCategories: "Todas las Categorías",
    noArticlesFound: "No se encontraron artículos",
    noArticlesHint: "Intenta con otro término de búsqueda o navega por categorías",
    backToHelpCenter: "Volver al Centro de Ayuda",
    wasHelpful: "¿Te resultó útil este artículo?",
    yes: "Sí",
    no: "No",
    thankYou: "¡Gracias por tu opinión!",
    tellUsMore: "Cuéntanos cómo podemos mejorar este artículo",
    submitFeedback: "Enviar Comentarios",
  },
};

export const HELP_ARTICLES_EN: HelpArticle[] = [
  {
    id: "rge-google-sheets-inventory",
    title: "Realtor Growth Engine: Connect and activate Google Sheets inventory",
    category: "Integrations",
    icon: Plug,
    keywords: ["real estate","RGE","Google Sheets","inventory","MLS","mapping","activate inventory","sync now","public details","flyer","showing"],
    content: "# Connect your property inventory with Google Sheets\n\nUse your own property inventory in Realtor Growth Engine (RGE), without an MLS connection. Google grants read-only access to spreadsheets your Google account can open. RGE reads the file and tab you select to preview mapped columns and sync authorized listings. Imported listings may inform AI-assisted recommendations. A public flyer shares only the listing fields you authorize. Your spreadsheet can remain private. Use only inventory you are authorized to use and share.\n\nFLOW: Prepare sheet → Connect Google → Find worksheets → Match columns → Preview inventory → Save source setup → Activate inventory → Sync now\n\n## 1. Prepare your spreadsheet\nOpen Realtor Growth Engine → Inventory sources → Google Sheets → Manage. Use Download template or Copy spreadsheet headers (paste into row 1) to see supported fields.\n- Put one property per row. Property ID, Sale / Rent and Status are required. Keep IDs unique, stable and formatted as plain text.\n- Use sale or rent and a recognized status such as active, sold or rented. Update status rather than reusing IDs.\n- Enter numeric prices without currency symbols or grouping separators. Include a three-letter currency code (USD, EUR, ILS, etc.) and a rental period for rentals (day, week, month or year).\n- Add title, property type, address, city, neighborhood, country, bedrooms, bathrooms, property and lot sizes (sqft or sqm), description, amenities and image URLs as available. Use YYYY-MM-DD dates and public HTTPS image links.\n\n## 2. Connect and map your columns\nClick Connect Google account and authorize access. Paste the private Google Sheets URL, click Find worksheets and select your Worksheet tab.\nUnder Match your columns, verify that each field points to its corresponding spreadsheet header. Mapping tells RGE which column supplies each property field. Choose Skip this field only for optional data you do not have. Do not map two fields to the same column.\n\n## 3. Choose what prospects can see\nMap the following independent per-property sharing controls. Enter yes only for information you are authorized to publish. Blank or no does not grant permission.\n- Public share: permits the basic public flyer (city, type, price and room counts). Required to share a Sheets listing publicly.\n- Public details: additionally permits mapped title, address, description, sizes and amenities. Does not authorize photos.\n- Public photos: separately permits mapped public image URLs on an otherwise shareable listing.\nThese permissions do not make your spreadsheet public.\n\n## 4. Preview, save and activate\nClick Preview inventory. Review the counts, sample properties, warnings, invalid rows and duplicate IDs. Correct any problems and preview again.\nIf authorized, check the inventory authorization box and click Save source setup.\n**Saving the source setup is not the same as activating inventory.**\nAt the top of the Google Sheets card, click Activate inventory. Once active, click Sync now if needed. Check that Inventory synchronized appears, with a successful sync time and the expected record counts. Scheduled syncs then keep the inventory updated.\n\n## 5. Update existing inventory\nFor changes to existing rows or new rows using the same mapped columns, edit the sheet and click Sync now or wait for the scheduled sync.\nFor a new or changed column, open Manage, click Find worksheets, select the same tab, map the field, Preview inventory, confirm authorization and Save source setup.\n**After saving a changed mapping, synchronization may become inactive. Click Activate inventory again, then Sync now if needed.** If sync is paused, click Resume sync. Do not disconnect or replace the worksheet just to add a column.\nExample: if Public details is in column AF (32), select 32 · Public details instead of Skip this field. Set yes on the authorized property rows and synchronize. A missing Sync now button usually means activation or resumption is needed.\n\n## 6. Prepare customer-facing flyers\nIn Business Profile, enter your public display name, brokerage and actual business phone with country code. Add your authorized profile photo and company logo if available. Use the connected Meta WhatsApp business number for the WhatsApp showing action, not the prospect's number.\nAn authorized flyer may include the property details and Realtor card with Request a showing and Contact Realtor actions. The WhatsApp showing action requires the published phone to match the connected business number; an eligible inquiry form or contact fallback may be available. The prospect sends the prefilled message; this is a showing request, not a confirmed appointment.\nCheck Preview Flyer and open the shared link as a visitor. Missing details? Verify the row has yes in Public share and Public details, that both are mapped, and that a successful sync occurred. Check that the source actually contains the missing fields. Photos additionally require Public photos = yes and valid image URLs. Never invent missing data. If branding is absent, check Business Profile. If an upload fails, try again or contact support.\n\n## 7. Use inventory in the Inbox\nOpen a buyer conversation and review matching properties in Copilot. In Require Realtor approval mode, review and insert a recommendation into the composer, edit the note and Send. In automatic mode, eligible matching properties can be sent when unattended WhatsApp authorization and other safeguards permit. A public flyer is not a booking confirmation.\nUse the contact Activity Timeline to verify delivery and property-specific showing interest. The Realtor coordinates and confirms the appointment.",
  },
  {
    id: "getting-started",
    title: "Getting Started with WhachatCRM",
    category: "Getting Started",
    icon: BookOpen,
    keywords: ["start", "begin", "new", "setup", "introduction", "channels", "unified inbox"],
    content: `
# Getting Started with WhachatCRM

Welcome to WhachatCRM! This guide will help you get up and running quickly with our unified multi-channel inbox.

## Step 1: Connect Your Channels

WhachatCRM brings supported channels into one unified inbox so your team can reply faster and keep lead history in one place.
- **WhatsApp**: Connected through Meta Embedded Signup
- **Instagram DMs**: Connected through Meta and linked Facebook Pages
- **Facebook Messenger**: Connected through your Facebook Page
- **Web Chat**: Website Chat Widget for inbound conversations in the unified Inbox
- **SMS, Telegram, and TikTok lead intake**: Available where enabled

To connect:
1. Go to **Settings** > **Communication Channels**
2. Click **Connect** on the channel you want to add
3. Follow the setup wizard instructions
4. Toggle the channel on when ready

## Step 2: Import or Add Contacts

You can add contacts manually or import them:
- **Manual**: Click the + button in Chats to create a new conversation
- **Import**: Go to Settings and use the import feature (Pro plan)

## Step 3: Start Messaging

Once connected, you can:
- Send and receive messages from all channels in one inbox
- System automatically routes replies to the right channel
- Add notes and tags to conversations
- Set follow-up reminders
- Track deals through pipeline stages

## Step 4: Set Up Automation

Create follow-ups, reminders, lead nurturing steps, and campaign flows across supported channels.
- **Pro**: Workflows, templates, follow-ups, Growth Engine automations, and AI-assisted triggers where enabled
- **AI Brain**: Included with Pro for smarter suggestions, context, and workflow intelligence
    `
  },
  {
    id: "ai-brain",
    title: "AI Brain - Your Business Assistant",
    category: "AI Brain",
    icon: Brain,
    keywords: ["ai", "brain", "assistant", "smart", "reply", "suggestion", "lead", "capture", "automation"],
    content: `
# AI Brain - Your Intelligent Business Assistant

AI Brain is a Pro feature that turns WhachatCRM into your tireless business assistant. It learns about your business and helps you respond faster, capture leads automatically, and never miss an opportunity.

## What is AI Brain?

Think of AI Brain as a smart assistant that:
- **Knows your business** - understands your products, services, hours, and sales goals
- **Suggests replies** - drafts contextual responses you can use with one click
- **Captures leads** - automatically extracts customer information from conversations
- **Adapts to your style** - choose from Neutral, Friendly, Professional, or Sales-focused tones

AI Brain is included with **Pro**. It adds deeper context, smarter Copilot, lead scoring, and workflow intelligence.

## What can AI Brain do?

### Smart Reply Suggestions
The AI reads the full conversation context and suggests professional, on-brand replies. You can review, edit, or send them with one click.

### Lead Qualification & Scoring
AI Brain automatically identifies and scores leads from 0-100 based on their intent, budget, and readiness to buy.

### Human Handoff
Set custom keywords that automatically trigger a human takeover, pausing the AI and notifying your team.

### Business Knowledge Base
Upload your company's unique information—products, pricing, policies, and FAQs. The AI uses this specific knowledge to provide accurate answers.

## Getting Started

1. **Upgrade to Pro** - AI Brain is included with Pro (and during the 14-day Pro trial)
2. **Open AI Brain** - Open **AI Brain** from the left navigation
3. **Add Business Knowledge** - Teach AI about your business
4. **Choose your AI behavior** - Start with suggestions and enable advanced modes only where your plan supports them
5. **Start Using** - Click the brain icon in any chat
    `
  },
  {
    id: "automation-templates",
    title: "Using Automation Templates",
    category: "Automation",
    icon: Zap,
    keywords: ["automation", "templates", "drip", "sequence", "workflow", "preset"],
    content: `
# Using Automation Templates

WhachatCRM provides pre-built automation templates to help you get started quickly with common business workflows.

## Available Template Categories

### Abandoned Cart Recovery
3-message sequence to recover abandoned carts with personalized follow-ups and discount codes.

### Lead Nurture
Welcome messages with options and automatic follow-ups if no response is received.

### Service Reminders
Appointment confirmations sent 24h and 1h before the appointment, plus post-service feedback requests.

### Promotions
Limited-time offers with urgency messaging to drive conversions.

## Industry-Specific Templates

We offer specialized templates for:
- **Healthcare & Clinics** - Appointment reminders with doctor names
- **Real Estate** - Property viewing scheduling and financing options
- **Travel & Tourism** - Trip reminders with checklists
- **E-commerce** - Cart recovery with product lists

## How to Use Templates

1. Go to **Templates**
2. Filter by language, category, or industry
3. Use the **eye** icon for a read-only preview of the sequence
4. Click **Use This Template** to create a **draft** campaign and open its editor
5. After the first draft, **Campaigns** appears under Automation & AI so you can return, edit, activate, or pause it

## Placeholders

Templates support dynamic placeholders like:
- \`{{name}}\` - Customer's name
- \`{{product_list}}\` - Items in cart
- \`{{discount_code}}\` - Promo code
- \`{{appointment_time}}\` - Scheduled time
- \`{{location}}\` - Business address
    `
  },
  {
    id: "billing",
    title: "Billing & Subscriptions",
    category: "Billing",
    icon: CreditCard,
    keywords: ["billing", "payment", "subscription", "plan", "upgrade", "cancel", "invoice"],
    content: `
# Billing & Subscriptions

Manage your WhachatCRM subscription and billing information.

## Available Plans

### Free
- Best for testing WhachatCRM
- Basic inbox access
- Limited active conversations
- 1 user
- Test supported channels
- Basic WhatsApp templates
- 50 Prospect AI discoveries per month

### Pro - $49/month
- Unlimited users
- 2,000 active conversations
- Manual Website Chat is unlimited under fair-use and abuse protections. It does not count toward your subscription conversation limit. Rule-based chatbots and AI follow their plan entitlements and applicable limits.
- Up to 5 WhatsApp Business accounts
- AI Chatbot and Website Chat Widget
- Workflow automation
- AI Copilot
- AI Brain included
- Growth Engines access where eligible
- Priority support

## Meta Conversation Fees

No WhachatCRM markup on Meta conversation pricing.

You pay Meta/WhatsApp conversation fees directly based on Meta's pricing model. WhachatCRM does not add additional per-message markups.

Your WhachatCRM subscription and Meta messaging charges are separate.

## How to Upgrade

1. Go to **Settings** > **Subscription**
2. Click **Upgrade** on your desired plan
3. Enter payment information
4. Your plan activates immediately

## Managing Your Subscription

- **View invoices**: Settings > Billing > Invoices
- **Update payment method**: Settings > Billing > Payment Method
- **Cancel subscription**: Settings > Billing > Cancel Plan

## Refunds

Contact support within 14 days of purchase for refund requests.
    `
  },
  {
    id: "connect-channels",
    title: "Connecting Communication Channels",
    category: "Integrations",
    icon: Plug,
    keywords: ["connect", "channel", "whatsapp", "sms", "telegram", "instagram", "facebook", "webchat"],
    content: `
# Connecting Communication Channels

# Connecting Communication Channels

Use this guide to connect WhatsApp, Facebook Messenger, and Instagram DMs to the unified inbox.

## Before You Start

- Log into the correct Facebook/Meta account before you begin
- Make sure you have admin access to the business, Page, and messaging assets
- Instagram must be a Professional account
- Instagram must be linked to a Facebook Page
- WhatsApp connects through Meta Embedded Signup
- Some Meta features may require approval before live customer messaging works

## Connect WhatsApp

FLOW: WhachatCRM → Meta Embedded Signup → Choose Business → Choose WhatsApp Account → Choose Phone Number → Return to WhachatCRM → Connection Verification → Ready

1. Open **Settings** → **Integrations / Channels**
2. Click **Connect WhatsApp**
3. Continue with Meta Embedded Signup
4. Select or create your business account
5. Select your WhatsApp Business Account
6. Select your phone number
7. Return to WhachatCRM
8. WhachatCRM verifies the connection automatically
9. If multiple numbers exist, choose the number you want connected

WhachatCRM does not add a markup to Meta conversation pricing. Your WhachatCRM subscription and Meta messaging charges are separate.

## Connect Facebook Messenger

FLOW: WhachatCRM → Meta Login → Choose Page/Account → Approve Permissions → Return to WhachatCRM → Inbox Ready

1. Open **Integrations**
2. Click **Connect Facebook**
3. Choose the Facebook Page
4. Approve requested permissions
5. Return to WhachatCRM
6. Test the inbox connection

## Connect Instagram

FLOW: WhachatCRM → Meta Login → Choose Page/Account → Approve Permissions → Return to WhachatCRM → Inbox Ready

1. Ensure Instagram is Professional
2. Ensure it is linked to a Facebook Page
3. Click **Connect Instagram**
4. Approve Meta permissions
5. Return to WhachatCRM
6. Verify inbox connection

If messages do not arrive, Meta permissions, account linkage, or app review may still need approval or configuration.

## Status Definitions

### Connected
Your channel is ready.

### Needs Attention
The connection exists but requires review or reconnection.

### Pending Review
Meta approval or setup may still be in progress.

### Not Connected
This channel has not been connected yet.

## Troubleshooting

- Make sure you used the correct Facebook/Meta admin account
- Confirm Instagram is linked to the correct Facebook Page
- Confirm the WhatsApp number is a production number
- Reconnect the channel if permissions changed
- Contact support if the connection still needs attention
    `
  },
];

export const HELP_ARTICLES_HE: HelpArticle[] = [
  {
    id: "rge-google-sheets-inventory",
    title: "Realtor Growth Engine: חיבור והפעלת מלאי נכסים ב-Google Sheets",
    category: "אינטגרציות",
    icon: Plug,
    keywords: ["נדל״ן","RGE","Google Sheets","מלאי","MLS","מיפוי","הפעלת מלאי","סנכרון עכשיו","פרטים ציבוריים","עלון","ביקור"],
    content: "# חיבור מלאי נכסים באמצעות Google Sheets\n\nאפשר להשתמש במלאי הנכסים שלכם ב-Realtor Growth Engine ‏(RGE) ללא חיבור MLS. Google מעניקה גישת קריאה בלבד לגיליונות שחשבון Google שלכם יכול לפתוח. RGE קוראת את הקובץ והלשונית שבחרתם כדי להציג תצוגה מקדימה של עמודות ממופות ולסנכרן נכסים שאישרתם. נכסים מיובאים עשויים לשמש להמלצות בסיוע AI. עלון ציבורי מציג רק שדות שאישרתם לשתף. הגיליון יכול להישאר פרטי. השתמשו רק במלאי שיש לכם הרשאה להשתמש בו ולשתף אותו.\n\nFLOW: הכנת גיליון → חיבור Google → חיפוש גיליונות → מיפוי עמודות → תצוגה מקדימה → שמירת הגדרות המקור → הפעלת מלאי → סנכרון עכשיו\n\n## 1. הכנת הגיליון\nפתחו את Realtor Growth Engine, עברו למקורות המלאי ובחרו Google Sheets ואז ניהול. השתמשו בהורדת תבנית או בהעתקת כותרות הגיליון והדביקו אותן בשורה 1.\n- כל נכס בשורה נפרדת. מזהה נכס, סוג עסקה וסטטוס הם שדות חובה. השתמשו במזהים ייחודיים וקבועים בפורמט טקסט.\n- הזינו sale או rent וסטטוס מוכר כגון active, sold או rented. עדכנו סטטוס במקום להשתמש שוב במזהים.\n- הזינו מחיר מספרי ללא סימני מטבע או מפרידי אלפים, קוד מטבע בן שלוש אותיות (USD, EUR, ILS) ובשכירות גם תקופה (day, week, month או year).\n- הוסיפו כותרת, סוג נכס, כתובת, עיר, שכונה, מדינה, חדרי שינה ורחצה, שטחי נכס ומגרש (sqft או sqm), תיאור, מאפיינים ותמונות ככל שקיימים. תאריכים בפורמט YYYY-MM-DD וקישורי תמונות ציבוריים מסוג HTTPS.\n\n## 2. חיבור ומיפוי העמודות\nלחצו על חיבור חשבון Google ואשרו גישה. הדביקו את כתובת הגיליון הפרטי, לחצו על חיפוש גיליונות ובחרו בלשונית המתאימה.\nבמיפוי העמודות בדקו שכל שדה ממופה לכותרת הנכונה בגיליון. המיפוי קובע מאיזו עמודה ייקראו הנתונים לכל שדה. בחרו דילוג על השדה רק אם מדובר בשדה אופציונלי שאין לכם. אין למפות אותה עמודה לשני שדות.\n\n## 3. בחירת המידע שיוצג ללקוחות\nמפו את שלוש הרשאות השיתוף הנפרדות לכל נכס. הזינו yes רק עבור מידע שמותר לכם לפרסם. ערך ריק או no אינם מעניקים הרשאה.\n- שיתוף ציבורי (Public share): מאפשר עלון בסיסי עם עיר, סוג, מחיר ומספר חדרים. נדרש לשיתוף ציבורי של נכס מגיליון.\n- פרטים ציבוריים (Public details): מאפשר בנוסף כותרת, כתובת, תיאור, שטחים ומאפיינים שמופו. אינו מתיר תמונות.\n- תמונות ציבוריות (Public photos): מתיר בנפרד כתובות תמונות שמופו לנכס המותר בשיתוף.\nהגיליון עצמו נשאר פרטי.\n\n## 4. תצוגה מקדימה, שמירה והפעלה\nלחצו על תצוגה מקדימה של המלאי. בדקו את מספרי השורות, הנכסים לדוגמה, האזהרות, השורות הלא תקינות והמזהים הכפולים. תקנו בעיות בגיליון והציגו שוב.\nאם יש לכם הרשאה, סמנו את תיבת האישור ולחצו על שמירת הגדרות המקור.\n**שמירת ההגדרות אינה מפעילה את סנכרון המלאי.**\nחזרו לראש כרטיס Google Sheets ולחצו על הפעלת מלאי. לאחר ההפעלה לחצו על סנכרון עכשיו במידת הצורך. ודאו שמוצג המלאי סונכרן, זמן הסנכרון האחרון שהצליח ומספר הרשומות הצפוי. סנכרונים מתוזמנים ישמרו את המלאי מעודכן.\n\n## 5. עדכון מלאי קיים\nלשינוי שורות או הוספת שורות באותן עמודות ממופות, ערכו את הגיליון ולחצו על סנכרון עכשיו או המתינו לסנכרון המתוזמן.\nבעת הוספה או שינוי של עמודה, פתחו ניהול, לחצו על חיפוש גיליונות, בחרו באותה לשונית, מפו את השדה, הציגו תצוגה מקדימה, אשרו הרשאה ושמרו את ההגדרות.\n**לאחר שמירת מיפוי ששונה, הסנכרון עשוי להפוך ללא פעיל. לחצו שוב על הפעלת מלאי ולאחר מכן על סנכרון עכשיו במידת הצורך.** אם הסנכרון מושהה, לחצו על חידוש סנכרון. אין צורך לנתק או להחליף את הלשונית רק כדי להוסיף עמודה.\nלדוגמה: אם Public details נמצאת בעמודה AF ‏(32), בחרו 32 · Public details במקום דילוג על השדה. הזינו yes בשורות המורשות וסנכרנו. אם סנכרון עכשיו אינו מופיע, בדקו אם נדרשת הפעלה או חידוש.\n\n## 6. הכנת עלוני נכסים ללקוחות\nבפרופיל העסק הגדירו שם תצוגה ציבורי, שם משרד תיווך ומספר טלפון עסקי אמיתי עם קידומת בינלאומית. הוסיפו תמונת פרופיל ולוגו מורשים אם קיימים. עבור בקשת ביקור ב-WhatsApp השתמשו במספר העסקי המחובר ל-Meta, ולא במספר הלקוח.\nעלון מורשה יכול לכלול פרטי נכס וכרטיס מתווך עם פעולות לבקשת ביקור וליצירת קשר. פעולת WhatsApp דורשת שהמספר הציבורי יתאים למספר העסקי המחובר. ייתכן שיוצג טופס פנייה או אמצעי קשר חלופי. הלקוח שולח את ההודעה המוכנה בעצמו; זו בקשת ביקור ולא פגישה מאושרת.\nבדקו את התצוגה המקדימה ופתחו את הקישור כמבקרים. אם חסרים פרטים, ודאו ש-Public share ו-Public details ממופים, שהערך בשורה הוא yes ושהסנכרון הצליח. ודאו שהפרטים קיימים בגיליון. תמונות דורשות גם Public photos = yes וכתובות תמונה תקינות. אין להמציא נתונים. אם המיתוג חסר, בדקו את פרופיל העסק. אם העלאה נכשלה, נסו שוב או פנו לתמיכה.\n\n## 7. שימוש במלאי בתיבת ההודעות\nפתחו שיחה עם לקוח ובדקו נכסים מתאימים ב-Copilot. במצב אישור מתווך, בדקו את ההמלצה, הוסיפו אותה לעורך ההודעה, ערכו ושלחו. במצב אוטומטי ניתן לשלוח נכסים מתאימים כאשר הרשאת WhatsApp ללא השגחה ושאר מנגנוני הבטיחות מאפשרים זאת.\nבדקו בציר זמן הפעילות של איש הקשר את אישור המסירה והעניין בביקור בנכס מסוים. המתווך מתאם ומאשר את הביקור.",
  },
  {
    id: "getting-started",
    title: "תחילת העבודה עם WhachatCRM",
    category: "תחילת עבודה",
    icon: BookOpen,
    keywords: ["התחלה", "חדש", "הגדרה", "מבוא", "ערוצים", "תיבת דואר מאוחדת"],
    content: `
# תחילת העבודה עם WhachatCRM

ברוכים הבאים ל-WhachatCRM! מדריך זה יעזור לך להתחיל במהירות עם תיבת הדואר המאוחדת רב-ערוצית שלנו.

## שלב 1: חיבור הערוצים שלך

WhachatCRM תומך ב-7 ערוצי הודעות בתיבת דואר מאוחדת אחת:
- **וואטסאפ**: דרך Meta Embedded Signup
- **SMS**: זמין כשמופעל
- **טלגרם**: חבר את הבוט שלך
- **הודעות אינסטגרם**: דרך אינטגרציית Meta
- **פייסבוק מסנג'ר**: דרך אינטגרציית Meta
- **צ'אט אתר**: ווידג'ט להטמעה באתר שלך
- **טיקטוק**: קליטת לידים בלבד

לחיבור:
1. עבור ל**הגדרות** > **ערוצי תקשורת**
2. לחץ על **חיבור** בערוץ שברצונך להוסיף
3. עקוב אחר הוראות אשף ההגדרה
4. הפעל את הערוץ כשתהיה מוכן

## שלב 2: ייבוא או הוספת אנשי קשר

ניתן להוסיף אנשי קשר ידנית או לייבא אותם:
- **ידני**: לחץ על כפתור + בצ'אטים ליצירת שיחה חדשה
- **ייבוא**: עבור להגדרות והשתמש בתכונת הייבוא (תוכנית Pro)

## שלב 3: התחל לשלוח הודעות

לאחר החיבור, תוכל:
- לשלוח ולקבל הודעות מכל הערוצים בתיבת דואר אחת
- המערכת מנתבת תשובות אוטומטית לערוץ הנכון
- להוסיף הערות ותגיות לשיחות
- להגדיר תזכורות מעקב
- לעקוב אחר עסקאות דרך שלבי הצינור

## שלב 4: הגדרת אוטומציה

חסוך זמן עם תכונות אוטומטיות:
- **הודעות היעדרות**: תשובה אוטומטית מחוץ לשעות העבודה
- **מגיבים אוטומטיים**: השב מיידית להודעות חדשות
- **גיבוי חכם**: ניתוב אוטומטי לערוץ גיבוי אם הראשי נכשל
- **רצפי טפטוף**: שליחת סדרת הודעות מתוזמנות (תוכנית Pro)
- **זרימות עבודה**: אוטומציה של תיוג והקצאות (תוכנית Pro)
    `
  },
  {
    id: "ai-brain",
    title: "AI Brain - העוזר העסקי שלך",
    category: "AI Brain",
    icon: Brain,
    keywords: ["ai", "בינה מלאכותית", "עוזר", "חכם", "תשובה", "הצעה", "ליד", "לכידה", "אוטומציה"],
    content: `
# AI Brain - העוזר העסקי החכם שלך

AI Brain הוא יכולת Pro שהופכת את WhachatCRM לעוזר עסקי בלתי נלאה. הוא לומד על העסק שלך ועוזר לך להגיב מהר יותר, ללכוד לידים אוטומטית, ולעולם לא לפספס הזדמנות.

## מה זה AI Brain?

חשוב על AI Brain כעוזר חכם ש:
- **מכיר את העסק שלך** - מבין את המוצרים, השירותים, השעות ויעדי המכירות שלך
- **מציע תשובות** - מנסח תגובות מותאמות הקשר שתוכל להשתמש בלחיצה אחת
- **לוכד לידים** - מחלץ אוטומטית מידע לקוחות משיחות
- **מתאים לסגנון שלך** - בחר בין נייטרלי, ידידותי, מקצועי או ממוקד מכירות

AI Assist כלול ב-**Pro**. AI Brain כלול ב-Pro — הוא מוסיף הקשר עמוק יותר, Copilot חכם יותר, דירוג לידים ואינטליגנציית תהליכים.

## מה AI Brain יכול לעשות?

### הצעות תשובה חכמות
ה-AI קורא את כל הקשר השיחה ומציע תשובות מקצועיות ומותאמות למותג. תוכל לבדוק, לערוך או לשלוח בלחיצה אחת.

### הסמכה ודירוג לידים
AI Brain מזהה ומדרג לידים אוטומטית מ-0-100 על סמך כוונה, תקציב ונכונות לרכוש.

### העברה לאדם
הגדר מילות מפתח מותאמות אישית שמפעילות אוטומטית השתלטות אנושית, משהות את ה-AI ומודיעות לצוות שלך.

### בסיס ידע עסקי
העלה את המידע הייחודי של החברה שלך - מוצרים, מחירים, מדיניות ושאלות נפוצות. ה-AI משתמש בידע הספציפי הזה לספק תשובות מדויקות.

## איך להתחיל

1. **שדרג ל-Pro** - AI Brain כלול ב-Pro (וגם בניסיון Pro של 14 יום)
2. **פתח AI Brain** - פתח **AI Brain** מהניווט השמאלי
3. **הוסף ידע עסקי** - למד את ה-AI על העסק שלך
4. **הגדר מצב AI** - בחר הצעה בלבד, טיוטה אוטומטית או היברידי
5. **התחל להשתמש** - לחץ על אייקון המוח בכל צ'אט
    `
  },
  {
    id: "automation-templates",
    title: "שימוש בתבניות אוטומציה",
    category: "אוטומציה",
    icon: Zap,
    keywords: ["אוטומציה", "תבניות", "טפטוף", "רצף", "זרימת עבודה", "תבנית מוכנה"],
    content: `
# שימוש בתבניות אוטומציה

WhachatCRM מספקת תבניות אוטומציה מוכנות מראש כדי לעזור לך להתחיל במהירות עם זרימות עבודה עסקיות נפוצות.

## קטגוריות תבניות זמינות

### שחזור עגלה נטושה
רצף של 3 הודעות לשחזור עגלות נטושות עם מעקבים מותאמים אישית וקודי הנחה.

### טיפוח לידים
הודעות ברוכים הבאים עם אפשרויות ומעקבים אוטומטיים אם לא התקבלה תגובה.

### תזכורות שירות
אישורי פגישות שנשלחים 24 שעות ושעה לפני הפגישה, בתוספת בקשות משוב לאחר השירות.

### מבצעים
הצעות לזמן מוגבל עם הודעות דחיפות להנעת המרות.

## תבניות ספציפיות לתעשייה

אנו מציעים תבניות מיוחדות ל:
- **בריאות וקליניקות** - תזכורות פגישות עם שמות רופאים
- **נדל"ן** - תיאום צפייה בנכסים ואפשרויות מימון
- **תיירות ונסיעות** - תזכורות טיול עם רשימות בדיקה
- **מסחר אלקטרוני** - שחזור עגלה עם רשימות מוצרים

## איך להשתמש בתבניות

1. עבור ל**תבניות**
2. סנן לפי שפה, קטגוריה או תעשייה
3. לחץ על **תצוגה מקדימה** לצפייה ברצף ההודעות
4. לחץ על **Use This Template** כדי ליצור קמפיין **טיוטה** ולפתוח את העורך
5. אחרי הטיוטה הראשונה, **קמפיינים** מופיע תחת אוטומציה ו-AI כדי לחזור, לערוך, להפעיל או להשהות

## מילוי מקום

תבניות תומכות במילוי מקום דינמי כמו:
- \`{{name}}\` - שם הלקוח
- \`{{product_list}}\` - פריטים בעגלה
- \`{{discount_code}}\` - קוד קופון
- \`{{appointment_time}}\` - זמן מתוזמן
- \`{{location}}\` - כתובת העסק
    `
  },
  {
    id: "billing",
    title: "חיובים ומנויים",
    category: "חיובים",
    icon: CreditCard,
    keywords: ["חיוב", "תשלום", "מנוי", "תוכנית", "שדרוג", "ביטול", "חשבונית"],
    content: `
# חיובים ומנויים

נהל את המנוי ופרטי החיוב שלך ב-WhachatCRM.

## תוכניות זמינות

### Free
- הטוב ביותר לבדיקת WhachatCRM
- גישה בסיסית לתיבת הדואר
- שיחות פעילות מוגבלות
- משתמש אחד
- בדיקת ערוצים נתמכים
- תבניות WhatsApp בסיסיות
- 50 גילויי Prospect AI בחודש

### Pro - $49/חודש
- משתמשים ללא הגבלה
- 2,000 שיחות פעילות
- צ׳אט ידני באתר אינו מוגבל בכפוף לשימוש הוגן ולמניעת שימוש לרעה. הוא אינו נספר במכסת השיחות של המנוי. צ׳אטבוטים מבוססי כללים ותכונות AI כפופים להרשאות ולמגבלות של התוכנית.
- עד 5 חשבונות WhatsApp Business
- צ׳אטבוט AI ווידג׳ט לאתר
- אוטומציית תהליכים
- AI Copilot
- AI Brain כלול
- גישה ל-Growth Engines כשזכאים
- תמיכה בעדיפות

## עמלות שיחה של Meta

אין תוספת מחיר של WhachatCRM על תמחור השיחות של Meta.

אתה משלם עמלות שיחה של Meta/WhatsApp ישירות לפי מודל התמחור של Meta. WhachatCRM לא מוסיפה תוספות לכל הודעה.

המנוי שלך ל-WhachatCRM וחיובי ההודעות של Meta נפרדים.

## איך לשדרג

1. עבור ל**הגדרות** > **מנוי**
2. לחץ על **שדרוג** בתוכנית הרצויה
3. הזן פרטי תשלום
4. התוכנית שלך מופעלת מיידית

## ניהול המנוי שלך

- **צפה בחשבוניות**: הגדרות > חיוב > חשבוניות
- **עדכן אמצעי תשלום**: הגדרות > חיוב > אמצעי תשלום
- **בטל מנוי**: הגדרות > חיוב > בטל תוכנית

## החזרים

פנה לתמיכה תוך 14 יום מהרכישה לבקשות החזר.
    `
  },
  {
    id: "connect-channels",
    title: "חיבור ערוצי תקשורת",
    category: "אינטגרציות",
    icon: Plug,
    keywords: ["חיבור", "ערוץ", "וואטסאפ", "sms", "טלגרם", "אינסטגרם", "פייסבוק", "צ'אט אתר"],
    content: `
# חיבור ערוצי תקשורת

השתמש במדריך זה כדי לחבר WhatsApp, Facebook Messenger והודעות Instagram לתיבת הדואר המאוחדת.

## לפני שמתחילים

- התחבר לחשבון Facebook/Meta הנכון
- ודא שיש לך הרשאות אדמין לעסק, לעמוד ולנכסי ההודעות
- חשבון Instagram חייב להיות Professional
- Instagram חייב להיות מקושר לעמוד Facebook
- WhatsApp מתחבר דרך Meta Embedded Signup
- חלק מתכונות Meta עשויות לדרוש אישור לפני הודעות ללקוחות חיים

## חיבור WhatsApp

FLOW: WhachatCRM → Meta Embedded Signup → בחירת עסק → בחירת חשבון WhatsApp → בחירת מספר טלפון → חזרה ל-WhachatCRM → אימות חיבור → מוכן

1. פתח **הגדרות** → **אינטגרציות / ערוצים**
2. לחץ **Connect WhatsApp**
3. המשך עם Meta Embedded Signup
4. בחר או צור את חשבון העסק
5. בחר את חשבון WhatsApp Business
6. בחר את מספר הטלפון
7. חזור ל-WhachatCRM
8. WhachatCRM מאמת את החיבור אוטומטית
9. אם קיימים מספר מספרים, בחר את המספר שברצונך לחבר

אין תוספת מחיר של WhachatCRM על תמחור השיחות של Meta. המנוי שלך וחיובי ההודעות של Meta נפרדים.

## חיבור Facebook Messenger

FLOW: WhachatCRM → Meta Login → בחירת עמוד/חשבון → אישור הרשאות → חזרה ל-WhachatCRM → תיבת דואר מוכנה

1. פתח **אינטגרציות**
2. לחץ **Connect Facebook**
3. בחר את עמוד Facebook
4. אשר את ההרשאות המבוקשות
5. חזור ל-WhachatCRM
6. בדוק את החיבור בתיבת הדואר

## חיבור Instagram

FLOW: WhachatCRM → Meta Login → בחירת עמוד/חשבון → אישור הרשאות → חזרה ל-WhachatCRM → תיבת דואר מוכנה

1. ודא ש-Instagram הוא חשבון Professional
2. ודא שהוא מקושר לעמוד Facebook
3. לחץ **Connect Instagram**
4. אשר הרשאות Meta
5. חזור ל-WhachatCRM
6. אמת את החיבור לתיבת הדואר

אם הודעות לא מגיעות, ייתכן שהרשאות Meta, קישור החשבון או סקירת האפליקציה עדיין דורשים אישור או הגדרה.

## הגדרות סטטוס

### מחובר
הערוץ מוכן.

### דורש תשומת לב
החיבור קיים אבל דורש בדיקה או חיבור מחדש.

### ממתין לאישור
ייתכן שאישור Meta או ההגדרה עדיין בתהליך.

### לא מחובר
הערוץ עדיין לא חובר.

## פתרון בעיות

- ודא שהשתמשת בחשבון Facebook/Meta אדמין הנכון
- ודא ש-Instagram מקושר לעמוד Facebook הנכון
- ודא שמספר WhatsApp הוא מספר production
- חבר מחדש את הערוץ אם ההרשאות השתנו
- פנה לתמיכה אם החיבור עדיין דורש תשומת לב
    `
  },
];

export const HELP_ARTICLES_ES: HelpArticle[] = [
  {
    id: "rge-google-sheets-inventory",
    title: "Realtor Growth Engine: conectar y activar el inventario de Google Sheets",
    category: "Integraciones",
    icon: Plug,
    keywords: ["inmobiliaria","RGE","Google Sheets","inventario","MLS","asignación","activar inventario","sincronizar ahora","detalles públicos","folleto","visita"],
    content: "# Conecta tu inventario de propiedades con Google Sheets\n\nUsa tu propio inventario en Realtor Growth Engine (RGE) sin conexión a MLS. Google concede acceso de solo lectura a las hojas de cálculo que puede abrir tu cuenta de Google. RGE lee el archivo y la pestaña que elijas para previsualizar las columnas asignadas y sincronizar los anuncios autorizados. Los anuncios importados pueden utilizarse en recomendaciones asistidas por IA. Un folleto público muestra solo los campos cuya publicación autorices. Tu hoja de cálculo puede seguir siendo privada. Usa únicamente inventario que tengas autorización para utilizar y compartir.\n\nFLOW: Preparar hoja → Conectar Google → Buscar pestañas → Asignar columnas → Previsualizar inventario → Guardar configuración → Activar inventario → Sincronizar ahora\n\n## 1. Prepara la hoja\nAbre Realtor Growth Engine → Fuentes de inventario → Google Sheets → Gestionar. Usa Descargar plantilla o Copiar encabezados de la hoja de cálculo (pégalos en la fila 1).\n- Una propiedad por fila. El ID, el tipo de operación (venta o alquiler) y el estado son obligatorios. Usa identificadores únicos, estables y en texto sin formato.\n- Usa sale o rent y un estado reconocido como active, sold o rented. Actualiza el estado sin reutilizar identificadores.\n- Introduce precios numéricos sin símbolos monetarios ni separadores de miles. Indica una moneda de tres letras (USD, EUR, ILS, etc.) y el período de alquiler (day, week, month o year).\n- Añade título, tipo, dirección, ciudad, barrio, país, dormitorios, baños, superficies de vivienda y terreno (sqft o sqm), descripción, comodidades e imágenes cuando estén disponibles. Usa fechas AAAA-MM-DD y enlaces HTTPS públicos para imágenes.\n\n## 2. Conecta y asigna las columnas\nPulsa Conectar cuenta de Google y autoriza el acceso. Pega la URL privada de Google Sheets, pulsa Buscar pestañas y elige la pestaña correcta.\nEn Asigna tus columnas, comprueba cada selector. La asignación indica qué columna corresponde a cada campo. Usa Omitir este campo solo para datos opcionales que no tengas. No asignes una columna a dos campos.\n\n## 3. Controla qué información verá el cliente\nAsigna los tres campos de permiso independientes por propiedad. Escribe yes únicamente para datos que puedas publicar. Una celda vacía o no no concede permiso.\n- Compartir públicamente (Public share): permite el folleto básico (ciudad, tipo, precio y número de habitaciones). Es necesario para compartir una propiedad de Sheets públicamente.\n- Detalles públicos (Public details): permite además título, dirección, descripción, superficies y comodidades asignados. No autoriza las fotos.\n- Fotos públicas (Public photos): permite por separado las URL de imágenes asignadas de una propiedad que se pueda compartir.\nLa hoja de cálculo sigue siendo privada.\n\n## 4. Previsualiza, guarda y activa\nPulsa Previsualizar inventario. Revisa los recuentos, los ejemplos de propiedades, los avisos, las filas no válidas y los ID duplicados. Corrige los problemas y vuelve a previsualizar.\nSi tienes autorización, marca la casilla de confirmación y pulsa Guardar configuración.\n**Guardar la configuración no activa la sincronización.**\nVuelve a la parte superior de la tarjeta Google Sheets. Pulsa Activar inventario. Cuando esté activo, pulsa Sincronizar ahora si es necesario. Comprueba que aparece Inventario sincronizado, con la hora de la última sincronización correcta y los recuentos esperados. Las sincronizaciones programadas mantienen el inventario actualizado.\n\n## 5. Actualiza el inventario existente\nPara modificar filas o añadir otras con las mismas columnas, edita la hoja y pulsa Sincronizar ahora o espera la sincronización programada.\nSi añades o cambias una columna, abre Gestionar, pulsa Buscar pestañas, selecciona la misma pestaña, asigna el campo, previsualiza, confirma la autorización y guarda la configuración.\n**Al guardar una asignación modificada, la sincronización puede quedar inactiva. Pulsa Activar inventario otra vez y Sincronizar ahora si es necesario.** Si está en pausa, pulsa Reanudar sincronización. No desconectes ni reemplaces la pestaña solo para añadir una columna.\nEjemplo: si Public details está en AF (32), selecciona 32 · Public details en vez de Omitir este campo. Escribe yes en las filas autorizadas y sincroniza. Si no aparece Sincronizar ahora, comprueba si debes activar o reanudar.\n\n## 6. Prepara los folletos para clientes\nEn el perfil de empresa, configura tu nombre público, agencia y teléfono profesional real con prefijo internacional. Añade una foto y un logotipo autorizados si están disponibles. Para solicitar visitas por WhatsApp, usa el número profesional conectado a Meta, no el número del cliente.\nUn folleto autorizado puede mostrar datos de la propiedad y la tarjeta del agente con acciones para solicitar una visita y contactar. La acción de WhatsApp requiere que el número publicado coincida con el número profesional conectado; puede existir un formulario de consulta o una alternativa de contacto. El cliente envía el mensaje precompletado: no es una cita confirmada.\nComprueba la vista previa y abre el enlace como visitante. Si faltan datos, verifica que Public share y Public details estén asignados, tengan yes en la fila y se haya completado la sincronización. Comprueba que los datos existan en la hoja. Las fotos requieren además Public photos = yes y URL válidas. No inventes datos. Si falta la marca, revisa el perfil de empresa. Si una carga falla, vuelve a intentarlo o contacta con soporte.\n\n## 7. Usa el inventario en la bandeja de entrada\nAbre una conversación y revisa las propiedades coincidentes en Copilot. En el modo de aprobación del agente, revisa la recomendación, insértala en el editor, modifica el mensaje y envíalo. En modo automático, las propiedades elegibles pueden enviarse cuando la autorización de WhatsApp sin supervisión y las demás protecciones lo permiten.\nConsulta el historial de actividad del contacto para verificar la entrega y el interés por una propiedad concreta. El agente coordina y confirma la visita.",
  },
  {
    id: "getting-started",
    title: "Primeros Pasos con WhachatCRM",
    category: "Primeros Pasos",
    icon: BookOpen,
    keywords: ["comenzar", "inicio", "nuevo", "configuración", "introducción", "canales", "bandeja unificada"],
    content: `
# Primeros Pasos con WhachatCRM

¡Bienvenido a WhachatCRM! Esta guía te ayudará a comenzar rápidamente con nuestra bandeja de entrada multicanal unificada.

## Paso 1: Conecta tus Canales

WhachatCRM soporta 7 canales de mensajería en una bandeja unificada:
- **WhatsApp**: Mediante Meta Embedded Signup
- **SMS**: Disponible donde esté habilitado
- **Telegram**: Conecta tu bot
- **Instagram DM**: Vía integración Meta
- **Facebook Messenger**: Vía integración Meta
- **Chat Web**: Widget embebible para tu sitio web
- **TikTok**: Solo captación de leads

Para conectar:
1. Ve a **Configuración** > **Canales de Comunicación**
2. Haz clic en **Conectar** en el canal que deseas agregar
3. Sigue las instrucciones del asistente de configuración
4. Activa el canal cuando estés listo

## Paso 2: Importa o Agrega Contactos

Puedes agregar contactos manualmente o importarlos:
- **Manual**: Haz clic en el botón + en Chats para crear una nueva conversación
- **Importar**: Ve a Configuración y usa la función de importación (plan Pro)

## Paso 3: Comienza a Enviar Mensajes

Una vez conectado, puedes:
- Enviar y recibir mensajes de todos los canales en una bandeja
- El sistema enruta automáticamente las respuestas al canal correcto
- Agregar notas y etiquetas a las conversaciones
- Establecer recordatorios de seguimiento
- Rastrear negocios a través de etapas del embudo

## Paso 4: Configura la Automatización

Ahorra tiempo con funciones automatizadas:
- **Mensajes de Ausencia**: Respuesta automática fuera del horario laboral
- **Auto-Respondedores**: Responde instantáneamente a nuevos mensajes
- **Respaldo Inteligente**: Enrutamiento automático al canal de respaldo si el principal falla
- **Secuencias de Goteo**: Envía series de mensajes programados (plan Pro)
- **Flujos de Trabajo**: Automatiza etiquetado y asignaciones (plan Pro)
    `
  },
  {
    id: "ai-brain",
    title: "AI Brain - Tu Asistente de Negocios",
    category: "AI Brain",
    icon: Brain,
    keywords: ["ia", "cerebro", "asistente", "inteligente", "respuesta", "sugerencia", "lead", "captura", "automatización"],
    content: `
# AI Brain - Tu Asistente de Negocios Inteligente

AI Brain es un poderoso complemento que convierte WhachatCRM en tu incansable asistente de negocios. Aprende sobre tu negocio y te ayuda a responder más rápido, capturar leads automáticamente y nunca perder una oportunidad.

## ¿Qué es AI Brain?

Piensa en AI Brain como un asistente inteligente que:
- **Conoce tu negocio** - entiende tus productos, servicios, horarios y objetivos de ventas
- **Sugiere respuestas** - redacta respuestas contextuales que puedes usar con un clic
- **Captura leads** - extrae automáticamente información del cliente de las conversaciones
- **Se adapta a tu estilo** - elige entre Neutral, Amigable, Profesional o enfocado en Ventas

AI Assist está incluido en **Pro**. AI Brain está incluido con Pro: añade contexto más profundo, Copilot más inteligente, puntuación de leads e inteligencia de flujos.

## ¿Qué puede hacer AI Brain?

### Sugerencias de Respuesta Inteligentes
La IA lee todo el contexto de la conversación y sugiere respuestas profesionales y acordes a tu marca. Puedes revisar, editar o enviar con un clic.

### Calificación y Puntuación de Leads
AI Brain identifica y califica leads automáticamente de 0-100 según su intención, presupuesto y disposición para comprar.

### Transferencia a Humano
Establece palabras clave personalizadas que activan automáticamente una toma de control humana, pausando la IA y notificando a tu equipo.

### Base de Conocimiento del Negocio
Sube la información única de tu empresa: productos, precios, políticas y preguntas frecuentes. La IA usa este conocimiento específico para proporcionar respuestas precisas.

## Cómo Empezar

1. **Actualiza a Pro** - AI Brain está incluido con Pro (y durante la prueba de Pro de 14 días)
2. **Abre AI Brain** - Abre **AI Brain** en la navegación izquierda
3. **Agrega Conocimiento del Negocio** - Enseña a la IA sobre tu negocio
4. **Configura el Modo IA** - Elige Solo Sugerencia, Auto Borrador o Híbrido
5. **Comienza a Usar** - Haz clic en el ícono del cerebro en cualquier chat
    `
  },
  {
    id: "automation-templates",
    title: "Uso de Plantillas de Automatización",
    category: "Automatización",
    icon: Zap,
    keywords: ["automatización", "plantillas", "goteo", "secuencia", "flujo de trabajo", "preestablecido"],
    content: `
# Uso de Plantillas de Automatización

WhachatCRM proporciona plantillas de automatización prediseñadas para ayudarte a comenzar rápidamente con flujos de trabajo comerciales comunes.

## Categorías de Plantillas Disponibles

### Recuperación de Carrito Abandonado
Secuencia de 3 mensajes para recuperar carritos abandonados con seguimientos personalizados y códigos de descuento.

### Nutrición de Leads
Mensajes de bienvenida con opciones y seguimientos automáticos si no se recibe respuesta.

### Recordatorios de Servicio
Confirmaciones de citas enviadas 24h y 1h antes de la cita, más solicitudes de retroalimentación post-servicio.

### Promociones
Ofertas por tiempo limitado con mensajes de urgencia para impulsar conversiones.

## Plantillas Específicas por Industria

Ofrecemos plantillas especializadas para:
- **Salud y Clínicas** - Recordatorios de citas con nombres de doctores
- **Bienes Raíces** - Programación de visitas a propiedades y opciones de financiamiento
- **Viajes y Turismo** - Recordatorios de viaje con listas de verificación
- **E-commerce** - Recuperación de carrito con listas de productos

## Cómo Usar las Plantillas

1. Ve a **Plantillas**
2. Filtra por idioma, categoría o industria
3. Haz clic en **Vista Previa** para ver la secuencia de mensajes
4. Haz clic en **Use This Template** para crear una campaña en **borrador** y abrir el editor
5. Tras el primer borrador, **Campañas** aparece en Automatización e IA para volver, editar, activar o pausar

## Marcadores de Posición

Las plantillas soportan marcadores dinámicos como:
- \`{{name}}\` - Nombre del cliente
- \`{{product_list}}\` - Artículos en el carrito
- \`{{discount_code}}\` - Código promocional
- \`{{appointment_time}}\` - Hora programada
- \`{{location}}\` - Dirección del negocio
    `
  },
  {
    id: "billing",
    title: "Facturación y Suscripciones",
    category: "Facturación",
    icon: CreditCard,
    keywords: ["facturación", "pago", "suscripción", "plan", "actualizar", "cancelar", "factura"],
    content: `
# Facturación y Suscripciones

Administra tu suscripción e información de facturación de WhachatCRM.

## Planes Disponibles

### Free
- Ideal para probar WhachatCRM
- Acceso básico a la bandeja
- Conversaciones activas limitadas
- 1 usuario
- Prueba de canales compatibles
- Plantillas básicas de WhatsApp
- 50 descubrimientos de Prospect AI al mes

### Pro - $49/mes
- Usuarios ilimitados
- 2.000 conversaciones activas
- El chat web manual es ilimitado, sujeto a las medidas de uso razonable y prevención de abuso. No cuenta para el límite de conversaciones de tu suscripción. Los chatbots basados en reglas y la IA siguen las funciones y los límites de tu plan.
- Hasta 5 cuentas de WhatsApp Business
- Chatbot con IA y chat del sitio web
- Automatización de flujos
- AI Copilot
- AI Brain incluido
- Acceso a Growth Engines donde corresponda
- Soporte prioritario

## Tarifas de conversación de Meta

WhachatCRM no agrega margen al precio de conversaciones de Meta.

Pagas las tarifas de conversación de Meta/WhatsApp directamente según el modelo de precios de Meta. WhachatCRM no agrega recargos por mensaje.

Tu suscripción de WhachatCRM y los cargos de mensajería de Meta son separados.

## Cómo Actualizar

1. Ve a **Configuración** > **Suscripción**
2. Haz clic en **Actualizar** en el plan deseado
3. Ingresa la información de pago
4. Tu plan se activa inmediatamente

## Administrar tu Suscripción

- **Ver facturas**: Configuración > Facturación > Facturas
- **Actualizar método de pago**: Configuración > Facturación > Método de Pago
- **Cancelar suscripción**: Configuración > Facturación > Cancelar Plan

## Reembolsos

Contacta a soporte dentro de los 14 días de la compra para solicitudes de reembolso.
    `
  },
  {
    id: "connect-channels",
    title: "Conectar Canales de Comunicación",
    category: "Integraciones",
    icon: Plug,
    keywords: ["conectar", "canal", "whatsapp", "sms", "telegram", "instagram", "facebook", "chat web"],
    content: `
# Conectar Canales de Comunicación

Usa esta guía para conectar WhatsApp, Facebook Messenger e Instagram DMs a la bandeja unificada.

## Antes de empezar

- Inicia sesión con la cuenta correcta de Facebook/Meta
- Necesitas acceso de administrador al negocio, Página y activos de mensajería
- Instagram debe ser una cuenta Professional
- Instagram debe estar vinculado a una Página de Facebook
- WhatsApp se conecta mediante Meta Embedded Signup
- Algunas funciones de Meta pueden requerir aprobación antes de enviar mensajes a clientes reales

## Conectar WhatsApp

FLOW: WhachatCRM → Meta Embedded Signup → Elegir negocio → Elegir cuenta WhatsApp → Elegir número → Volver a WhachatCRM → Verificación → Listo

1. Abre **Configuración** → **Integraciones / Canales**
2. Haz clic en **Connect WhatsApp**
3. Continúa con Meta Embedded Signup
4. Selecciona o crea tu cuenta de negocio
5. Selecciona tu WhatsApp Business Account
6. Selecciona tu número de teléfono
7. Vuelve a WhachatCRM
8. WhachatCRM verifica la conexión automáticamente
9. Si existen varios números, elige el número que quieres conectar

WhachatCRM no agrega margen al precio de conversaciones de Meta. Tu suscripción y los cargos de mensajería de Meta son separados.

## Conectar Facebook Messenger

FLOW: WhachatCRM → Meta Login → Elegir Página/Cuenta → Aprobar permisos → Volver a WhachatCRM → Bandeja lista

1. Abre **Integraciones**
2. Haz clic en **Connect Facebook**
3. Elige la Página de Facebook
4. Aprueba los permisos solicitados
5. Vuelve a WhachatCRM
6. Prueba la conexión en la bandeja

## Conectar Instagram

FLOW: WhachatCRM → Meta Login → Elegir Página/Cuenta → Aprobar permisos → Volver a WhachatCRM → Bandeja lista

1. Asegúrate de que Instagram sea Professional
2. Asegúrate de que esté vinculado a una Página de Facebook
3. Haz clic en **Connect Instagram**
4. Aprueba los permisos de Meta
5. Vuelve a WhachatCRM
6. Verifica la conexión de la bandeja

Si los mensajes no llegan, permisos de Meta, vinculación de cuentas o revisión de la app pueden necesitar aprobación o configuración.

## Estados

### Conectado
Tu canal está listo.

### Requiere atención
La conexión existe pero requiere revisión o reconexión.

### Pendiente de revisión
La aprobación o configuración de Meta puede seguir en progreso.

### No conectado
Este canal todavía no se ha conectado.

## Solución de problemas

- Asegúrate de usar la cuenta correcta de Facebook/Meta con permisos de administrador
- Confirma que Instagram esté vinculado a la Página de Facebook correcta
- Confirma que el número de WhatsApp sea de producción
- Reconecta el canal si cambiaron los permisos
- Contacta a soporte si la conexión sigue requiriendo atención
    `
  },
];

export function getHelpArticles(language: HelpLanguage): HelpArticle[] {
  switch (language) {
    case "he":
      return HELP_ARTICLES_HE;
    case "es":
      return HELP_ARTICLES_ES;
    default:
      return HELP_ARTICLES_EN;
  }
}

export function getHelpCategories(language: HelpLanguage): HelpCategory[] {
  return HELP_CATEGORIES[language] || HELP_CATEGORIES.en;
}

export function getHelpUITranslations(language: HelpLanguage) {
  return HELP_UI_TRANSLATIONS[language] || HELP_UI_TRANSLATIONS.en;
}
