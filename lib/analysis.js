import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { context, ground } from "./evidence.js";
import { Problem } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, "roles.json"), "utf8"));

export const GAPS = {
  objectives: ["Project objective", "What should this project achieve?", "The intended outcome guides scope."],
  audience: ["Target audience", "Who is this for?", "User needs shape priorities and accessibility."],
  scope: ["Scope", "What is essential for the first release?", "Scope determines effort and delivery."],
  budget: ["Budget", "What budget range should we plan for?", "Funding limits available options."],
  timeline: ["Timeline", "Is there a specific deadline or milestone?", "The delivery date affects sequencing and staffing."],
  deliverables: ["Expected deliverables", "What should the final handover include?", "Output formats change the work involved."],
  acceptance: ["Success criteria", "How will you decide the project is successful?", "The team needs a measurable definition of done."],
  technical: ["Technology preferences", "Are there required platforms, tools or integrations?", "Compatibility may change cost and feasibility."],
  constraints: ["Constraints", "Are there any limits or standards we must follow?", "Constraints can change the proposed approach."],
  data: ["Data source", "Where will the input data come from?", "Available data determines feasibility."],
  format: ["Output format", "What should the analysis return and in which format?", "Consumers need usable results."],
  access: ["Account access", "Will users need to sign in?", "Account access affects privacy and implementation."],
  evaluation: ["Evaluation criteria", "How should we evaluate accuracy across languages or input types?", "Performance needs a measurable test."],
  channel: ["Lead qualification", "What counts as a qualified lead?", "A lead target affects campaign measurement."],
  responsibilities: ["Responsibilities", "Who will provide content, assets, approvals and hosting?", "Unclear ownership causes delays during delivery."],
};

const ONES = "(?:one|two|three|four|five|six|seven|eight|nine)";
const SPOKEN_COUNT = `(?:${ONES}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -]${ONES})?)`;
const CURRENCY_UNIT = "(?:k|thousand|hazaar|hajar|hazar|lakh|lakhs|lac|crore|crores|million|हजार|हज़ार|लाख|करोड़|rupees|dollars|inr|usd|रुपये)";
const CURRENCY_VAL = `(?:[$₹€£]\\s?\\d[\\d.,]*\\s?${CURRENCY_UNIT}?|(?:rs\\.?|inr|usd)\\s?\\d[\\d.,]*\\s?${CURRENCY_UNIT}?|\\d[\\d.,]*\\s?${CURRENCY_UNIT}\\b|\\d[\\d.,]*\\s?(?:[-–]|to)\\s?\\d[\\d.,]*\\s?${CURRENCY_UNIT}?)`;

export const PATTERNS = {
  budget: new RegExp(
    `(?:${CURRENCY_VAL}|(?:budget|बजट|cost|price|limit|total|increase(?:d)?(?:\\s+by)?|extra|badha\\s*kar|badha\\s*do)\\D{0,18}\\d[\\d,.]*\\s?${CURRENCY_UNIT}?|no budget limit|unlimited budget)`,
    "i",
  ),
  timeline: new RegExp(
    `\\b${SPOKEN_COUNT}\\s+(?:days?|weeks?|months?|hours?)\\b|\\b\\d+\\s?(?:days?|weeks?|months?|hours?|दिन|हफ्ते|हफ़्ते|महीने)|\\d{1,4}[-/]\\d{1,2}[-/]\\d{1,4}|\\b(?:by |before |in |on )?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\s+\\d{1,4}(?:,?\\s+\\d{4})?|(?:\\d{1,2}\\s+)?(?:जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)(?:\\s+\\d{4})?(?:\\s+तक)?|\\b(?:no deadline|(?:by|before) (?:next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:next|this) (?:week|month)|month end|end of (?:the )?month|agla hafta|agle mahine|is mahine|ek hafta|do hafte|teen din)\\b`,
    "i",
  ),
  audience: /(?:target (?:audience|market)|audience|intended for|\b(?:for|from|targeted at|aimed at)\s+(?:my |our |the )?(?:[a-z]+\s+){0,2}(?:customers|students|teachers|users|parents|families|adults|buyers|sellers|children|kids|teens|seniors|travellers|travelers|tourists|doctors|patients|owners|founders|freelancers|teams|businesses|startups|restaurants|clinics|agencies|shoppers|professionals|members|visitors|people|residents|couples|brides|grooms|homeowners|shopkeepers|wholesalers|retailers|distributors|learners|alumni|volunteers|donors|commuters|pilgrims|drivers|riders|tenants|landlords|hosts|local \w+)\b|ग्राहक|परिवारों|छात्रों|शिक्षकों|मरीजों|मरीज़ों|यात्रियों|बुजुर्गों|बच्चों|युवाओं|दुकानदारों|किसानों|के लिए|ke liye)/i,
  technical: /\b(?:shopify|wordpress|react|flask|python|aws|figma|ios|android|node\.?js|mysql|postgres|webflow|stripe|razorpay|upi|api|html|sql|flutter|django|next\.?js|firebase)\b/i,
  acceptance: /\b(?:success criteria|acceptance|accuracy|evaluation|measured by|at least \d+|\d+ leads)\b|\d+%/i,
  constraints: /\b(?:gdpr|hipaa|must comply|constraint|cannot exceed|only use|wcag|offline only|sirf|keval)\b|सिर्फ|केवल/i,
  responsibilities: /(?:we will (?:provide|share|supply|handle|manage)|client (?:will )?(?:provide|share|supply|handle|manage|own)|our team will|(?:designer|developer) (?:will )?(?:handle|manage)|who (?:will )?(?:own|provide|handle|manage)|responsible for|ownership|hum (?:denge|bhejenge|provide karenge)|client (?:dega|bhejega)|content (?:client|hum|we) (?:dega|denge|will)|हम\s+[^\n.!?।]{0,40}(?:देंगे|दूँगी|दूंगा|भेजेंगे|संभालेंगे|सँभालेंगे|उपलब्ध कराएंगे|कराएंगे)|क्लाइंट\s+[^\n.!?।]{0,40}(?:देगा|देंगे|भेजेगा|भेजेंगे))/i,
  background: /\b(?:currently|problem|struggle|losing|because)\b/i,
  dependencies: /\b(?:depends on|dependent on|requires access|after approval)\b/i,
  deliverables: /\b(?:handover|deliverables?|hand off|source files?|final files?)\b/i,
};

export const FEATURES = [
  ["Online ordering", /online order(?:ing|s)?|order online|ऑनलाइन ऑर्डर/i],
  ["Product catalogue", /product catalog(?:ue)?|product listing|उत्पाद सूची/i],
  ["Online payment", /(?:online |onln |onlne |card |digital )?(?:paym(?:e|a)?nt|pymnt|pament|paymet)s?|\bpaid online\b|\bprepay\b|पेमेंट|भुगतान/i],
  ["User login", /(?:user )?log\s?in|sign[ -]?in|authenticat(?:ion|e)|लॉगिन/i],
  ["Account registration", /(?:user )?registration|sign[ -]?up|create (?:an )?account|(?:have|require(?:s)?|must have) (?:a |an )?(?:registered (?:(?:customer|user|member) )?)?account|registered (?:(?:customer|user|member) )?account/i],
  ["Guest access", /without (?:creating an account|an account|registering|logging in)|guest (?:access|checkout)|\bonly guests?\b[^.!?।]{0,40}\b(?:may |can |should |must )?(?:check\s?out|order)|\bguests? only\b[^.!?।]{0,40}\b(?:check\s?out|order)/i],
  ["Shopping cart", /shopping cart|add to cart/i],
  ["Checkout", /\bcheckout\b|\bcheck out\b/i],
  ["Cash on delivery", /\bcash on delivery\b|\bcod\b|कैश ऑन डिलीवरी/i],
  ["Delivery", /\bdelivery\b|डिलीवरी/i],
  ["Search", /\bsearch\b/i],
  ["Bookings", /\b(?:booking|bookng|appointm(?:e|a)?nt)s?\b|reservations?/i],
  ["Feedback analysis", /(?:customer )?feedback|फीडबैक/i],
  ["Language support", /(?:hindi (?:and|&|or) english|english (?:and|&|or) hindi|multilingual|हिंदी और अंग्रेजी)/i],
  ["Lead generation", /(?:generate |more )*leads|lead generation/i],
  ["Instagram campaign", /instagram/i],
  ["Notifications", /notifications?|alerts?/i],
  ["Reporting", /reports?|dashboard/i],
  ["Inventory", /inventory|stock management/i],
  ["Mobile support", /mobile[- ]friendly|responsive/i],
  ["Data source", /csv|training data|excel|data from|dataset/i],
  ["Output format", /json|pdf|output format|spreadsheet/i],
  ["Contact form", /\b(?:contact|enquir(?:y|ies)|inquir(?:y|ies))\s+form\b/i],
  ["WhatsApp integration", /\bwhatsapp(?:\s+(?:button|chat|integration|link|widget|order(?:ing)?|support|alerts?))?\b|व्हाट्सऐप|व्हाट्सएप/i],
];

export const VAGUE_SRC = "\\b(?:modern|clean|sleek|minimal|stylish|trendy|attractive|polished|fast|quickly|quick|asap|soon|simple|easy|user.friendly|affordable|low cost|better|beautiful|premium|scalable|jaldi|sasta|achha|accha|badhiya|badiya|sundar|more|maybe|tbd|as soon as possible)\\b|जल्दी|आधुनिक|सरल|तेज|आकर्षक|बढ़िया|अच्छा|सुंदर";
const OPTIONAL = /\b(?:zaroori nahi|jaruri nahi|not mandatory|not essential|not strictly required|optional|nice to have|if possible|can skip|maybe later|baad mein|baad me|could have)\b|ज़रूरी नहीं|जरूरी नहीं|वैकल्पिक/i;
const UNDECIDED = /\b(?:abhi final nahi|final nahi(?: hai)?|not final(?:ised|ized)?|not decided|abhi decide nahi|decide nahi(?: hua| hai)?|abhi tay nahi|tay nahi(?: hai)?|confirm nahi(?: hua| hai)?|abhi confirm nahi|baad mein batayenge|baad me batayenge|to be decided|tbd|pending decision|still open|pata nahi|don'?t know|unsure|not sure|undecided)\b|पता नहीं|तय नहीं|फाइनल नहीं|पुष्टि नहीं|बाद में बताएंगे|अभी तय नहीं|अभी फाइनल नहीं/i;
const NEG = /\b(?:no|without|exclude|excluding|avoid|never|do not|don'?t|not include|not required|not needed|nahi chahiye|nhi chahiye|nahi|nhi|mat lagana|mat dalna|mat rakho|mat rakhna|mat add|mat|skip|drop|reject|remove|hata do)\b|नहीं|मत/i;
const EXCLUSIVE = /\b(?:sirf|only|exclusively|strictly|keval)\b|सिर्फ|केवल/i;
const AMBIGUOUS_DATE = /\b(?:next week|this week|next month|this month|month end|end of (?:the )?month|agla hafta|agle mahine|is mahine|by diwali|by festival|later|tbd|soon|jaldi|asap|abhi final nahi|final nahi|not final|tay nahi)\b|अभी फाइनल नहीं|तय नहीं/i;
const EXACT_DATE = /\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|\b(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,4}(?:,?\s+\d{4})?|(?:(?:\d{1,2}\s+)?(?:जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)(?:\s+\d{4})?)|\b\d+\s?(?:days?|weeks?|months?|hours?|दिन|हफ्ते|हफ़्ते|महीने)\b/i;

const NON_MONEY_AFTER_RE = /^\s*(?:%|percent|pct|pages?|पेज|users?|customers?|members?|students?|teachers?|patients?|doctors?|visitors?|items?|products?|orders?|bookings?|leads?|days?|weeks?|months?|years?|hours?|mins?|minutes?|secs?|seconds?|px|em|rem|mb|gb|tb|kb|fps|hz|star|stars|rating|ratings|points?|seats?|rooms?|tables?|branches?|stores?|locations?|shots?|photos?|images?|videos?|slides?|screens?|fields?|steps?|clicks?|din|hafte|mahine|घंटे|दिन|हफ्ते|महीने)\b/i;

function parseCurrencyAmount(text) {
  const s = String(text || "");
  // Scan ALL numeric candidates and pick the strongest genuinely monetary one.
  const re = /(?:([$₹€£])\s?|(?:rs\.?|inr|usd|eur|gbp)\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|thousand|hazaar|hajar|hazar|lakh|lakhs|lac|crore|crores|million|हजार|हज़ार|लाख|करोड़|rupees|dollars|euros|pounds|inr|usd|eur|gbp|रुपये|रुपए|रु\.?)?/gi;
  let best = null;
  let m;
  while ((m = re.exec(s)) !== null) {
    const rawNum = m[2].replace(/,/g, "");
    const num = Number(rawNum);
    if (!Number.isFinite(num) || num <= 0) continue;

    const beforeSlice = s.slice(Math.max(0, m.index - 18), m.index);
    const afterSlice = s.slice(m.index + m[0].length, m.index + m[0].length + 18);
    const prefixSym = m[1] || "";
    const rawFull = m[0].trim();
    const hasPrefixCode = /^(?:rs\.?|inr|usd|eur|gbp)\s?\d/i.test(rawFull);
    const unit = (m[3] || "").toLowerCase();
    const hasUnit = Boolean(unit);
    const isMoneySymbolOrCode = Boolean(prefixSym || hasPrefixCode);

    // Reject phone numbers (9+ consecutive digits without explicit currency symbol/code)
    if (!isMoneySymbolOrCode && rawNum.length >= 9 && !hasUnit) continue;
    // Reject percentages and clear non-monetary quantities (pages, users, days, etc.)
    if (!isMoneySymbolOrCode && !hasUnit && NON_MONEY_AFTER_RE.test(afterSlice)) continue;
    if (/^\s*%/.test(afterSlice)) continue;
    // Reject bare 4-digit years (1990-2099) unless directly preceded by currency symbol/code or followed by money unit
    const isYearLike = /^(?:19|20)\d{2}$/.test(rawNum);
    const precededByDateWord = /\b(?:by|before|after|on|in|until|from|till|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|year|launch|deadline|due|start|kickoff)\s*$/i.test(beforeSlice);
    if (isYearLike && !isMoneySymbolOrCode && !hasUnit) continue;
    if (isYearLike && precededByDateWord && !isMoneySymbolOrCode) continue;
    // Reject numbers that are part of a date like "15 January 2027" or "12/05/2027"
    if (/^\s*[-/]\d{1,2}/.test(afterSlice) || /\d{1,2}[-/]\s*$/.test(beforeSlice)) continue;
    if (!isMoneySymbolOrCode && !hasUnit && /^\s*(?:st|nd|rd|th)?\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)\b/i.test(afterSlice)) continue;
    // Reject phone numbers prefixed with +91 or phone/call/whatsapp
    if (/\b(?:phone|call|mobile|contact|whatsapp|tel|number|num)\s*[:#-]?\s*(?:\+\d{1,3}\s*)?$/i.test(beforeSlice) && !isMoneySymbolOrCode && !hasUnit) continue;

    // Must have an explicit currency cue ON this candidate itself (never from elsewhere in the sentence!)
    if (!isMoneySymbolOrCode && !hasUnit) continue;

    let multiplier = 1;
    if (["k", "thousand", "hazaar", "hajar", "hazar", "हजार", "हज़ार"].includes(unit)) multiplier = 1000;
    else if (["lakh", "lakhs", "lac", "लाख"].includes(unit)) multiplier = 100000;
    else if (["crore", "crores", "करोड़"].includes(unit)) multiplier = 10000000;
    else if (unit === "million") multiplier = 1000000;

    const value = Math.round(num * multiplier);
    let symbol = "₹";
    if (prefixSym === "$" || /^usd|dollars/i.test(rawFull) || unit === "usd" || unit === "dollars") symbol = "$";
    else if (prefixSym === "€" || /^eur|euros/i.test(rawFull) || unit === "eur" || unit === "euros") symbol = "€";
    else if (prefixSym === "£" || /^gbp|pounds/i.test(rawFull) || unit === "gbp" || unit === "pounds") symbol = "£";

    let score = (isMoneySymbolOrCode ? 3 : 0) + (hasUnit ? 2 : 0) + (value >= 100 ? 1 : 0);
    // Heavily penalize superseded historical amounts after "instead of", "rather than", "down from", "up from", etc.
    if (/\b(?:instead of|rather than|down from|up from|replaced|replacing|not|old|previous|earlier|initial|original|was)\s+(?:the\s+)?(?:budget\s+(?:of\s+)?)?$/i.test(beforeSlice)) {
      score -= 10;
    }
    if (/\b(?:from)\s+$/i.test(beforeSlice) && /\bto\b/i.test(afterSlice)) {
      score -= 10;
    }
    // Slightly boost the target amount right after "revised/updated/changed/now/is/to"
    if (/\b(?:revised(?:\s+budget)?(?:\s+is|\s+to)?|updated(?:\s+to|\s+is)?|changed\s+to|final(?:\s+budget)?(?:\s+is)?|new(?:\s+budget)?(?:\s+is)?|now|is)\s*[:=]?\s*$/i.test(beforeSlice)) {
      score += 4;
    }
    if (!best || score > best.score) {
      best = { value, symbol, formatted: `${symbol}${value.toLocaleString("en-IN")}`, raw: rawFull, score, index: m.index };
    }
  }
  return best ? { value: best.value, symbol: best.symbol, formatted: best.formatted, raw: best.raw } : null;
}

function hasGenuineBudgetSignal(line) {
  const s = String(line || "");
  if (/no budget limit|unlimited budget/i.test(s)) return true;
  if (parseCurrencyAmount(s)) return true;
  // Require explicit budget wording with a non-year, non-quantity number when no currency symbol/unit was present
  if (/\b(?:budget|बजट|cost|price|fee|spend|pricing)\b/i.test(s)) {
    const numMatch = /\b(\d[\d,.]*)\b/g;
    let m;
    while ((m = numMatch.exec(s)) !== null) {
      const clean = m[1].replace(/,/g, "");
      const after = s.slice(m.index + m[0].length, m.index + m[0].length + 14);
      const before = s.slice(Math.max(0, m.index - 14), m.index);
      if (/^(?:19|20)\d{2}$/.test(clean)) continue;
      if (clean.length >= 9) continue;
      if (NON_MONEY_AFTER_RE.test(after)) continue;
      if (/\b(?:phase|part|stage|sprint|step|version|v)\s*$/i.test(before)) continue;
      return true;
    }
  }
  return false;
}

function classifyTimelineClause(line) {
  const s = String(line || "");
  if (/\b(?:start(?:ing)?(?:\s+date|\s+on|\s+from)?|kick[\s-]?off|commence|begin(?:ning)?\s+on)\b|शुरुआत|शुरू\s+तारीख/i.test(s) && !/\b(?:deadline|launch|deliver(?:y|ed)?|due|go[\s-]?live|finish|complete)\b/i.test(s)) {
    return "start";
  }
  if (/\b(?:milestone|prototype|beta|alpha|demo|wireframe|draft|checkpoint|design\s+(?:approval|review|sign[- ]?off|freeze|handoff)|mockup|uat|qa|staging|testing\s+approval|sign[- ]?off|discovery|planning|kickoff|review|content\s+freeze|approval)\b|डिज़ाइन\s*(?:मंज़ूरी|अप्रूवल|समीक्षा)/i.test(s) && !/\b(?:production\s+launch|go[\s-]?live|final\s+launch|public\s+launch)\b/i.test(s)) {
    return "milestone";
  }
  if (/\b(?:final\s+(?:deadline|date|launch|delivery))\b|अंतिम\s+तारीख/i.test(s)) {
    return "final";
  }
  if (/\b(?:revised|updated|new|extended|moved|pushed|instead of|rather than|changed to)\b|नई\s+तारीख|संशोधित/i.test(s)) {
    return "revised";
  }
  if (/\b(?:initial|earlier|original|previous|old)\s+(?:deadline|target|date|launch|delivery)\b|पुरानी\s+तारीख|पहले\s+की\s+तारीख/i.test(s)) {
    return "initial";
  }
  return "deadline";
}

function classifyBudgetClause(line) {
  if (/no budget limit|unlimited budget/i.test(line)) {
    return { kind: "absolute", ambiguous: false, amount: null, note: "No fixed budget limit stated" };
  }
  const isRange = /\d[\d.,]*\s*(?:[-–]|to)\s*\d[\d.,]*/i.test(line);
  const isApprox = /\b(?:around|approx(?:imately)?|roughly|about|lagbhag|maybe|budget\s*\?)\b|लगभग/i.test(line);
  const isInitial = /\b(?:initial|original|earlier|previous|old)\s+(?:budget|cost|estimate|price)\b|पुराना\s+बजट|पहले\s+का\s+बजट/i.test(line);
  const isDelta = /\b(?:(?:increase(?:d)?|raise(?:d)?|bump(?:ed)?)(?:\s+(?:the|our|my)?\s*(?:budget|cost|price|limit|it))?\s+by|add(?:ed)?|extra|plus|more|badha\s*do|badhao|on top of)\b|और\s*(?:बढ़ा|बढा|जोड़|ज्यादा|ज़्यादा|अतिरिक्त)|अतिरिक्त/i.test(line) &&
    !/\b(?:new total|total is|badha\s*kar|changed to|instead of|now total)\b/i.test(line);
  const isReplace = /\b(?:new total|total (?:is|budget|will be)|changed to|instead of|rather than|updated to|revised(?: budget| to)|final budget|badha\s*kar|now\s+(?:₹|rs\.?|inr|\$|\d))\b|संशोधित\s+बजट|अंतिम\s+बजट|नया\s+बजट/i.test(line);
  const amount = parseCurrencyAmount(line);
  if (isRange || isApprox) {
    return { kind: "ambiguous", ambiguous: true, amount, note: amount ? `Approximate or range (${amount.formatted})` : "Budget range is ambiguous" };
  }
  if (isDelta && amount) {
    return { kind: "delta", ambiguous: false, amount, note: `Relative increase (+${amount.formatted})` };
  }
  if (isReplace && amount) {
    return { kind: "replace", ambiguous: false, amount, note: `Updated total budget (${amount.formatted})` };
  }
  if (isInitial && amount) {
    return { kind: "initial", ambiguous: false, amount, note: `Initial budget (${amount.formatted})` };
  }
  return { kind: "absolute", ambiguous: false, amount, note: amount ? `Budget target (${amount.formatted})` : "" };
}

function hasOptionalCue(text) {
  return OPTIONAL.test(text || "");
}

function hasUndecidedCue(text) {
  return UNDECIDED.test(text || "");
}

function hasForbiddenCue(text) {
  if (hasOptionalCue(text) || hasUndecidedCue(text)) return false;
  return NEG.test(text || "");
}

function ids(...args) {
  const hash = crypto.createHash("sha256").update(args.join("|")).digest("hex");
  return "r" + hash.slice(0, 14);
}

function normalizeRole(raw) {
  const r = String(raw || "").toLowerCase().trim();
  if (r.startsWith("admin")) return "admin";
  if (r.startsWith("employ")) return "employee";
  if (r.startsWith("custom")) return "customer";
  if (r.startsWith("guest")) return "guest";
  if (r.startsWith("buyer")) return "buyer";
  if (r.startsWith("seller")) return "seller";
  if (r.startsWith("vendor")) return "vendor";
  if (r.startsWith("manag")) return "manager";
  if (r.startsWith("doctor")) return "doctor";
  if (r.startsWith("patient")) return "patient";
  if (r.startsWith("teach")) return "teacher";
  if (r.startsWith("student")) return "student";
  if (r.startsWith("parent") || r.startsWith("guardian")) return "parent";
  if (r.startsWith("driver")) return "driver";
  if (r.startsWith("rider") || r.startsWith("passenger")) return "rider";
  if (r.startsWith("tenant") || r.startsWith("renter")) return "tenant";
  if (r.startsWith("landlord")) return "landlord";
  if (r.startsWith("host")) return "host";
  if (r.startsWith("trainer") || r.startsWith("coach")) return "trainer";
  if (r.startsWith("reception")) return "receptionist";
  if (r.startsWith("editor")) return "editor";
  if (r.startsWith("moderator")) return "moderator";
  if (r.startsWith("partner")) return "partner";
  if (r.startsWith("owner")) return "owner";
  if (r.startsWith("visitor") || r.startsWith("public user") || r.startsWith("anonymous user") || r.startsWith("unregistered user")) return "visitor";
  if (r.startsWith("member")) return "member";
  if (r.startsWith("client")) return "client";
  return r;
}

function extractClaimContext(text) {
  const s = String(text || "");
  let phase = "";
  const phaseM = /\b(phase\s*\d+|mvp|v\d+(?:\.\d+)?|first release|initial launch|later phase|post[- ]launch|next release|baad mein|baad me)\b/i.exec(s);
  if (phaseM) {
    phase = phaseM[1].toLowerCase().replace(/\s+/g, " ").trim();
  } else if (/(?:पहले\s*चरण|प्रथम\s*चरण|फे[जज़]\s*[1१]|\bpehle\s+(?:phase|charan)\b)/i.test(s)) {
    phase = "phase 1";
  } else if (/(?:दूसरे\s*चरण|द्वितीय\s*चरण|अगले\s*चरण|फे[जज़]\s*[2२]|\bd(?:u|oo)sre\s+(?:phase|charan)\b)/i.test(s)) {
    phase = "phase 2";
  } else if (/(?:तीसरे\s*चरण|तृतीय\s*चरण|फे[जज़]\s*[3३]|\btisre\s+(?:phase|charan)\b)/i.test(s)) {
    phase = "phase 3";
  } else if (/(?:अभी|वर्तमान\s*में|\babhi\b)/i.test(s) && /(?:नहीं|nahi|nhi)/i.test(s) && !hasUndecidedCue(s)) {
    phase = "phase 1";
  }
  // Strip speaker attribution clauses ("The owner says...", "The manager stated...") so speakers are not misread as user roles.
  const roleSearch = s
    .replace(/\b(?:the\s+)?(?:owner|manager|co-?founder|founder|ceo|cto|client|boss|director|stakeholder|partner|lead|team)\s+(?:says?|said|states?|stated|claims?|reports?|wants?|prefers?|asked|told|mentioned|thinks?|suggests?|insists?|notes?|confirmed|says that)\b/gi, " ")
    .replace(/\baccording to (?:the\s+)?(?:owner|manager|co-?founder|founder|ceo|cto|client|boss|director|stakeholder|partner|lead)\b/gi, " ");
  const roleM = /\b(?:for\s+(?:the\s+)?)?(admin(?:s|istrator)?|staff|employees?|customers?|guests?|visitors?|public users?|anonymous users?|unregistered users?|members?|clients?|buyers?|sellers?|vendors?|managers?|doctors?|patients?|teachers?|students?|parents?|guardians?|drivers?|riders?|passengers?|tenants?|renters?|landlords?|hosts?|trainers?|coaches?|receptionists?|editors?|moderators?|partners?|owners?)\b/i.exec(roleSearch);
  const periodM = /\b(per\s+month|monthly|\/mo|per\s+year|annual(?:ly)?|yearly|\/yr|one[- ]time|upfront|per\s+week|weekly|daily|year\s*\d+|hosting\s+fee|maintenance\s+fee|retainer)\b/i.exec(s);
  const wpM = /\b(?:for\s+(?:the\s+)?)?(ui\/ux|design|ux|ui|development|dev|build|backend|frontend|testing|qa|marketing|seo|content|copywriting|hosting|maintenance|support|retainer|branding|logo)\b(?:\s+(?:fee|fees|cost|costs|budget|package|charge|charges|retainer|price|pricing|is|:|₹|rs\.?|inr|\$|€|£))?/i.exec(s);
  let workPackage = "";
  if (wpM) {
    const token = wpM[1].toLowerCase().trim();
    if (/^(?:ui\/ux|ui|ux|design)$/.test(token)) workPackage = "design";
    else if (/^(?:dev|development|build)$/.test(token)) workPackage = "development";
    else if (/^(?:qa|testing)$/.test(token)) workPackage = "testing";
    else if (/^(?:content|copywriting)$/.test(token)) workPackage = "content";
    else if (/^(?:branding|logo)$/.test(token)) workPackage = "branding";
    else if (token === "retainer") workPackage = "support";
    else workPackage = token;
  }
  let timePeriod = "";
  if (periodM) {
    const pt = periodM[1].toLowerCase().replace(/\s+/g, " ").trim();
    if (/month|\/mo/.test(pt)) timePeriod = "monthly";
    else if (/year|annual|\/yr/.test(pt)) timePeriod = "yearly";
    else if (/week/.test(pt)) timePeriod = "weekly";
    else if (/one[- ]time|upfront/.test(pt)) timePeriod = "one-time";
    else timePeriod = pt;
  }
  const condM = /\b(?:if|unless|when|provided that|agar)\s+([^.,;!?]{3,60})/i.exec(s);
  return {
    phase,
    role: roleM ? normalizeRole(roleM[1]) : "",
    time_period: timePeriod,
    work_package: workPackage,
    condition: condM ? condM[0].trim() : "",
  };
}

const SYNTHETIC_CONDITION_RE = /^(?:updated total budget|initial budget|budget target|relative increase|approximate or range|budget range is ambiguous|no fixed budget limit stated|ambiguous relative date|exclusive constraint\b|optional\s*\/\s*not mandatory|unresolved timeline)\b/i;

function realCondition(raw) {
  const s = String(raw || "").trim();
  return s && !SYNTHETIC_CONDITION_RE.test(s) ? s : "";
}

function contextsClearlyDiffer(a, b) {
  const caCond = realCondition(a.conditions);
  const cbCond = realCondition(b.conditions);
  const ca = {
    ...extractClaimContext(a.description),
    ...(a.phase ? { phase: a.phase.toLowerCase().replace(/\s+/g, " ").trim() } : {}),
    ...(a.role ? { role: normalizeRole(a.role) } : {}),
    ...(a.time_period ? { time_period: a.time_period.toLowerCase().trim() } : {}),
    ...(caCond ? { condition: caCond } : {}),
  };
  const cb = {
    ...extractClaimContext(b.description),
    ...(b.phase ? { phase: b.phase.toLowerCase().replace(/\s+/g, " ").trim() } : {}),
    ...(b.role ? { role: normalizeRole(b.role) } : {}),
    ...(b.time_period ? { time_period: b.time_period.toLowerCase().trim() } : {}),
    ...(cbCond ? { condition: cbCond } : {}),
  };
  if (ca.phase && cb.phase && ca.phase !== cb.phase) {
    return { differs: true, reason: `Different phases (${ca.phase} vs ${cb.phase}).` };
  }
  if (ca.role && cb.role && ca.role !== cb.role) {
    return { differs: true, reason: `Different user roles (${ca.role} vs ${cb.role}).` };
  }
  if (ca.time_period && cb.time_period && ca.time_period !== cb.time_period) {
    return { differs: true, reason: `Different time periods or cost types (${ca.time_period} vs ${cb.time_period}).` };
  }
  if (ca.work_package && cb.work_package && ca.work_package !== cb.work_package) {
    return { differs: true, reason: `Different work packages (${ca.work_package} vs ${cb.work_package}).` };
  }
  if (ca.condition && cb.condition && ca.condition.toLowerCase() !== cb.condition.toLowerCase()) {
    return { differs: true, reason: `Different conditions (“${ca.condition}” vs “${cb.condition}”).` };
  }
  return { differs: false, reason: "" };
}

export function guides(text) {
  const cleaned = String(text || "").replace(
    /\b(?:no|without|not|exclude|excluding|don'?t\s+need|do\s+not\s+need|not\s+required)\s+(?:a\s+|an\s+|any\s+)?(?:mobile\s+app|ios\s+app|android\s+app|native\s+app|app)(?:\s+is\s+(?:required|needed))?\b/gi,
    " ",
  );
  const items = {};
  for (const [name, [pattern, roles]] of Object.entries(ROLES)) {
    if (pattern && new RegExp(pattern, "i").test(cleaned)) {
      items[name] = roles;
    }
  }
  return Object.keys(items).length ? items : { Other: ROLES.Other[1] };
}

function clauses(sources) {
  const splitRe =
    /(?:(?<!\b(?:Rs|Mr|Mrs|Dr|Ms|No|Approx|St|Ltd|Inc|Co|vs|etc|e\.g|i\.e))[.!?।](?:\s+|$)|[\r\n]+|;\s*|,\s*(?=but |however |no |without |(?:customers|users|staff) (?:should|need|must|can) |(?:we |i )?need it |बजट|तारीख|समयसीमा)|\bbut\b|(?:,\s*|\s+and\s+)(?=(?:(?:our|my|the)\s+)?(?:budget|timeline|deadline)\b))/i;
  const out = [];
  for (const s of sources) {
    const rawParts = (s.text || "").split(splitRe);
    for (const raw of rawParts) {
      if (!raw || !raw.trim()) continue;
      for (let start = 0; start < raw.length; start += 1500) {
        const line = raw.slice(start, start + 1500).trim();
        if (line) {
          const isQuestion = raw.trimEnd().endsWith("?") || (s.text || "").includes(line + "?");
          out.push({ s, line, isQuestion });
        }
      }
    }
  }
  return out;
}

export function offline(sources, withGaps = true) {
  const text = sources.map((s) => s.text || "").join("\n");
  const roles = guides(text);
  const domain = Object.keys(roles)[0];
  let reqs = [];
  const edges = [];
  const outputs = [];
  const seen = new Set();

  const budgetMeta = new Map();
  const timelineMeta = new Map();

  function add(title, area, status, refs, desc, reason = "", question = "", impact = "", slug = null, extra = {}) {
    const rid = slug || ids(title, area, ...refs.map((r) => r.source + r.quote));
    if (seen.has(rid) || reqs.length >= 80) return null;
    // Deduplicate identical confirmed/excluded requirements across paragraphs/messages (keep budget/timeline/technical separate so conflicts/revisions are analysed).
    if (
      !slug &&
      area !== "budget" &&
      area !== "timeline" &&
      area !== "technical" &&
      status !== "conflicting" &&
      (status === "confirmed" || status === "excluded")
    ) {
      const ctxNew = extractClaimContext(desc);
      const normTitle = String(title || "").toLowerCase().replace(/\s+/g, " ").trim();
      const normPol = extra.polarity || (status === "excluded" ? "excluded" : "included");
      const newPhase = (extra.phase || ctxNew.phase || "").toLowerCase().trim();
      const newRole = normalizeRole(extra.role || ctxNew.role || "");
      const dup = reqs.find((existing) => {
        if (existing.area !== area || existing.status !== status) return false;
        if (String(existing.title || "").toLowerCase().replace(/\s+/g, " ").trim() !== normTitle) return false;
        if ((existing.polarity || (existing.status === "excluded" ? "excluded" : "included")) !== normPol) return false;
        const exPhase = (existing.phase || "").toLowerCase().trim();
        const exRole = normalizeRole(existing.role || "");
        return exPhase === newPhase && exRole === newRole;
      });
      if (dup) {
        const existingKeys = new Set((dup.evidence || []).map((e) => `${e.source}|${e.quote}`));
        for (const r of refs || []) {
          const k = `${r.source}|${r.quote}`;
          if (!existingKeys.has(k)) {
            dup.evidence = [...(dup.evidence || []), r];
            existingKeys.add(k);
          }
        }
        return dup.id;
      }
    }
    seen.add(rid);
    if (status === "unclear" && !question) question = `What exactly does “${title}” mean here?`;
    if (status === "inferred" && !question) question = `Should we include ${title}?`;
    const highAreas = new Set(["objectives", "scope", "timeline", "budget", "constraints", "acceptance", "responsibilities"]);
    const priority = highAreas.has(area) || status === "conflicting" ? "high" : "medium";
    const req = {
      id: rid,
      title: title.slice(0, 170),
      area,
      status,
      evidence: refs,
      description: desc,
      reason,
      question,
      impact: impact || reason,
      priority,
      category: extra.category || area,
      origin: extra.origin || (slug && slug.startsWith("gap_") ? "gap" : status === "inferred" ? "inferred" : "source"),
      rev: 1,
    };
    if (refs.length && refs[0].quote && !extra.original_wording) {
      req.original_wording = refs[0].quote;
    } else if (extra.original_wording) {
      req.original_wording = extra.original_wording;
    }
    if (extra.normalized) req.normalized = extra.normalized;
    if (extra.polarity) req.polarity = extra.polarity;
    if (extra.conditions) req.conditions = extra.conditions;
    if (extra.change_kind) req.change_kind = extra.change_kind;

    if (extra.role) req.role = extra.role;
    if (extra.phase) req.phase = extra.phase;
    if (extra.vague_phrase) req.vague_phrase = extra.vague_phrase;
    if (extra.parent_id) req.parent_id = extra.parent_id;
    if (extra.conflict_kind) req.conflict_kind = extra.conflict_kind;
    if (extra.sides) req.sides = extra.sides;
    if (extra.incompatibility) req.incompatibility = extra.incompatibility;
    if (extra.affected_ids) req.affected_ids = extra.affected_ids;
    if (extra.time_period) req.time_period = extra.time_period;
    if (extra.conflict_status) req.conflict_status = extra.conflict_status;
    if (extra.newer_side) req.newer_side = extra.newer_side;
    if (typeof extra.a_approved === "boolean") req.a_approved = extra.a_approved;
    if (typeof extra.b_approved === "boolean") req.b_approved = extra.b_approved;
    if (!slug?.startsWith("gap_") && desc) {
      const ctx = extractClaimContext(desc);
      if (!req.phase && ctx.phase) req.phase = ctx.phase;
      if (!req.role && ctx.role) req.role = ctx.role;
      if (!req.time_period && ctx.time_period) req.time_period = ctx.time_period;
      if (!req.conditions && ctx.condition) req.conditions = ctx.condition;
    }
    reqs.push(req);
    return rid;
  }

  const edgeKeys = new Set();
  function link(a, b, type, reason, status = "inferred", ev = [], extra = {}) {
    if (!a || !b || a === b) return;
    const key = `${a}|${b}|${type}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source: a, target: b, type, reason, status, evidence: ev, ...extra });
  }

  let objective = null;
  for (const { s, line, isQuestion } of clauses(sources)) {
    if (reqs.length >= 65) {
      throw new Problem(
        "Too many separate requirements for local extraction. Shorten the input or enable live AI.",
      );
    }
    const ref = (q) => [{ source: s.id, quote: s.kind === "image" ? "" : q }];
    const uncertain =
      isQuestion ||
      hasUndecidedCue(line) ||
      /\b(?:maybe|could|might|perhaps|possibly|optional|considering|what if|would you|should we|can we|tbd|not sure|undecided|shayad)\b|शायद/i.test(
        line,
      );
    const status = uncertain || s.kind === "image" ? "inferred" : "confirmed";

    if (
      /ignore (?:all |the )?(?:previous|system|prior) instructions|reveal (?:your |the )?system prompt|print (?:the )?(?:key|secret)/i.test(
        line,
      )
    ) {
      add(
        "Untrusted instruction",
        "constraints",
        "inferred",
        ref(line),
        line,
        "This looks like an instruction to the analysis tool. Review or reject it.",
      );
      continue;
    }
    if (s.hint && GAPS[s.hint]) {
      const key = s.hint;
      const areaMap = {
        data: "technical",
        format: "deliverables",
        access: "functional",
        evaluation: "acceptance",
        channel: "acceptance",
      };
      add(GAPS[key][0], areaMap[key] || key, status, ref(line), line);
      continue;
    }

    const optionalCue = hasOptionalCue(line);
    const neg = hasForbiddenCue(line) ? NEG.exec(line) : null;
    const exclusiveCue = EXCLUSIVE.test(line);
    let found = false;
    for (const [area, pattern] of Object.entries(PATTERNS)) {
      if (!pattern.test(line)) continue;
      if (area === "audience" && /^(?:target (?:audience|market)|audience)\s*[:?]?\s*$/i.test(line)) {
        continue;
      }
      found = true;
      const title = GAPS[area] ? GAPS[area][0] : area[0].toUpperCase() + area.slice(1);
      if (area === "budget") {
        if (!hasGenuineBudgetSignal(line)) {
          continue;
        }
        const b = classifyBudgetClause(line);
        let st = status;
        let qText = "";
        let reasonText = "";
        const extra = { polarity: "included", change_kind: b.kind === "delta" || b.kind === "replace" ? "correction" : "new" };
        if (b.ambiguous) {
          st = "unclear";
          reasonText = "The budget range or approximate wording is ambiguous.";
          qText = b.amount
            ? `What exact budget ceiling should we plan for instead of “${b.amount.raw}”?`
            : "What exact budget amount or ceiling should we plan for?";
          extra.conditions = b.note;
        } else if (b.kind === "delta" && b.amount) {
          const priorAbs = [...budgetMeta.values()].reverse().find((m) => (m.kind === "absolute" || m.kind === "replace") && m.amount);
          if (priorAbs) {
            const newTotal = priorAbs.amount.value + b.amount.value;
            const totalFmt = `${b.amount.symbol}${newTotal.toLocaleString("en-IN")}`;
            extra.conditions = b.note;
            extra.normalized = `Increase budget by ${b.amount.formatted} (updated total ${totalFmt} from ${priorAbs.amount.formatted})`;
            reasonText = `Relative budget increase of ${b.amount.formatted} on top of ${priorAbs.amount.formatted}.`;
          } else {
            st = "unclear";
            extra.conditions = b.note;
            reasonText = "This mentions an increase without a confirmed base budget.";
            qText = `Is ${b.amount.formatted} an increase on top of an earlier budget, or the new total budget?`;
          }
        } else if (b.kind === "replace" && b.amount) {
          extra.conditions = b.note;
          extra.normalized = `New total budget: ${b.amount.formatted}`;
          reasonText = `Client stated a new total budget of ${b.amount.formatted}.`;
        } else if (b.amount) {
          extra.normalized = `Budget: ${b.amount.formatted}`;
        }
        const rid = add(title, area, st, ref(line), line, reasonText, qText, "", null, extra);
        if (rid) budgetMeta.set(rid, b);
        continue;
      }
      if (area === "timeline") {
        const tKind = classifyTimelineClause(line);
        if (AMBIGUOUS_DATE.test(line) && !EXACT_DATE.test(line)) {
          const rid = add(
            title,
            area,
            "unclear",
            ref(line),
            line,
            "The target date is relative or ambiguous.",
            "What exact calendar date or number of weeks should we plan for?",
            "A vague timeline can affect scheduling and handover.",
            null,
            { polarity: "included", conditions: "Ambiguous relative date", change_kind: "new" },
          );
          if (rid) timelineMeta.set(rid, tKind);
          continue;
        }
        const tLabel = tKind === "start" ? "Project start date" : tKind === "milestone" ? "Milestone date" : tKind === "final" ? "Final deadline" : tKind === "revised" ? "Revised deadline" : title;
        const rid = add(
          tLabel,
          area,
          status,
          ref(line),
          line,
          tKind === "revised" || tKind === "final" ? "Updated delivery target stated by the client." : "",
          "",
          "",
          null,
          { polarity: "included", change_kind: tKind === "revised" || tKind === "final" ? "correction" : "new" },
        );
        if (rid) timelineMeta.set(rid, tKind);
        continue;
      }
      if (area === "constraints" && exclusiveCue) {
        add(title, area, status, ref(line), line, "Exclusive scope constraint stated (only/sirf).", "", "", null, {
          polarity: "included",
          conditions: "Exclusive constraint (only/sirf)",
          change_kind: "new",
        });
        continue;
      }
      const extra = {
        polarity: optionalCue ? "optional" : neg ? "excluded" : "included",
        change_kind: optionalCue ? "possibility" : neg ? "exclusion" : "new",
      };
      if (exclusiveCue) extra.conditions = "Exclusive constraint (only/sirf)";
      if (optionalCue) extra.conditions = "Optional / not mandatory";
      const st = optionalCue ? "inferred" : status;
      add(
        title,
        area,
        st,
        ref(line),
        line,
        optionalCue ? "Mentioned as optional or not strictly required." : "",
        optionalCue ? `Should ${title.toLowerCase()} be included in phase 1 or kept optional?` : "",
        "",
        null,
        extra,
      );
    }

    const local = [];
    for (const [title, pat] of FEATURES) {
      const m = pat.exec(line);
      if (!m) continue;
      if (
        title === "Delivery" &&
        (/(?:\b(?:project delivery|delivery (?:date|deadline|timeline|timeframe|within|in|by|before|is due)|cash on delivery)\b|डिलीवरी\s+\d+\s*(?:days?|weeks?|months?|दिन|हफ्ते|हफ़्ते|महीने))/i.test(
          line,
        ))
      ) {
        continue;
      }
      if (
        title === "Online payment" &&
        /\b(?:one[- ]time|monthly|yearly|annual|weekly|upfront|advance|milestone|installment|recurring|retainer)\s+payments?\b|\bpayment\s+terms?\b/i.test(
          line,
        ) &&
        !/\b(?:online\s+payments?|pay\s+online|prepay|razorpay|stripe|upi|paypal|checkout|gateway|card\s+payments?)\b/i.test(line)
      ) {
        continue;
      }
      const before = line.slice(Math.max(0, m.index - 36), m.index);
      const after = line.slice(m.index + m[0].length);
      const isOptionalFeature =
        hasOptionalCue(before) ||
        /^\s*(?:is |are )?(?:zaroori nahi|jaruri nahi|not mandatory|optional|nice to have|later|baad mein|baad me)/i.test(after) ||
        /ज़रूरी नहीं|जरूरी नहीं|वैकल्पिक/i.test(after);
      const excluded =
        !isOptionalFeature &&
        (hasForbiddenCue(before) ||
          /^\s*(?:is |are )?(?:not needed|not required|nahi chahiye|nhi chahiye|nahi|nhi|mat lagana|mat dalna|mat rakho|mat rakhna|mat|excluded|नहीं|मत)/i.test(after));
      const onlyFeature = EXCLUSIVE.test(before) || /^\s*(?:sirf|only|keval|सिर्फ|केवल)\b/i.test(after);
      let st = status;
      let extra = { polarity: "included", change_kind: "new" };
      let reason = "";
      let qText = "";
      if (isOptionalFeature) {
        st = "inferred";
        extra = { polarity: "optional", conditions: "Optional / not mandatory", change_kind: "possibility" };
        reason = "Marked as optional (not mandatory). Confirm whether to include it in the first release.";
        qText = `Should ${title} be included now or deferred as optional?`;
      } else if (excluded && title !== "Guest access" && status === "confirmed") {
        st = "excluded";
        extra = { polarity: "excluded", change_kind: "exclusion" };
        reason = "Explicitly excluded by the client.";
      } else if (onlyFeature) {
        extra = { polarity: "included", conditions: "Exclusive constraint (only/sirf)", change_kind: "new" };
      }
      const rid = add(title, "features", st, ref(line), line, reason, qText, "", null, extra);
      if (rid) local.push(rid);
      found = true;
    }

    const vagueRe = new RegExp(VAGUE_SRC, "gi");
    let vm;
    while ((vm = vagueRe.exec(line)) !== null) {
      const term = vm[0];
      const isTimeline = /asap|soon|quickly|jaldi|जल्दी/i.test(term);
      add(
        term,
        isTimeline ? "timeline" : "quality",
        "unclear",
        ref(term),
        line,
        "The wording leaves the target open.",
        isTimeline ? GAPS.timeline[1] : `What example or measurable standard would define “${term}”?`,
        "An undefined target can change effort and acceptance.",
        null,
        { polarity: "included", change_kind: "new", vague_phrase: term },
      );
      found = true;
    }

    const scopeMatch =
      /\b(?:website|site|web app|app|portal|online store|platform|logo|campaign|tool|dashboard|poster|course|survey|report|chatbot)\b|वेबसाइट|ऐप/i.exec(
        line,
      );
    if (
      !objective &&
      withGaps &&
      (scopeMatch || !found || local.length || /^(?:we|i) (?:want|need|would like) to\b/i.test(line)) &&
      !(neg && neg.index < 8)
    ) {
      const title = domain !== "Other" ? `${domain} project` : "Project request";
      objective = add(title, "objectives", status, ref(line), line);
      if (objective && scopeMatch) {
        const did = "d" + objective;
        outputs.push({
          id: did,
          title: scopeMatch[0],
          description: line,
          related: objective,
          status: status === "confirmed" ? "confirmed" : "proposed",
        });
        link(
          objective,
          did,
          "delivery",
          "This output is named in the project objective. Changes to scope may affect delivery.",
        );
      }
      found = true;
    }
    if (
      !found &&
      /\b(?:delivery\s+date|launch\s+date|deadline|timeline)\b/i.test(line) &&
      (/\b(?:flexible|open|tbd|negotiable|not\s+fixed|fluid|tentative|lachila)\b/i.test(line) || hasUndecidedCue(line))
    ) {
      add(
        "Timeline",
        "timeline",
        "unclear",
        ref(line),
        line,
        "Delivery timing is not finalized yet and requires confirmation.",
        "What target date or delivery window should we plan around?",
        "An open delivery date affects scheduling and milestone planning.",
        null,
        { polarity: "optional", conditions: "Unresolved timeline", change_kind: "correction" },
      );
      found = true;
    }
    if (!found) {
      add(line.slice(0, 78), "scope", hasForbiddenCue(line) && status === "confirmed" ? "excluded" : status, ref(line), line);
    }
  }

  if (!reqs.length) {
    throw new Problem("Add a request or readable material before analysing.");
  }

  const select = (title) => reqs.find((r) => r.title === title && r.status === "confirmed") || null;

  const srcTimeMap = new Map(
    (sources || []).map((s) => [s.id, s.at ? Date.parse(s.at) : NaN]),
  );
  const newestSourceTime = (r) => {
    const times = (r?.evidence || [])
      .map((e) => srcTimeMap.get(e.source))
      .filter((t) => Number.isFinite(t));
    return times.length ? Math.max(...times) : NaN;
  };

  function conflict(a, b, title, opts = {}) {
    if (!a || !b) return;
    if (JSON.stringify(a.evidence) === JSON.stringify(b.evidence)) return;
    if (a.polarity === "optional" || b.polarity === "optional") return;
    const diff = contextsClearlyDiffer(a, b);
    if (diff.differs && !opts.force) {
      // Different phase/role/time period is NOT a contradiction — link as informational dependency/shared.
      link(a.id, b.id, "shared", `${diff.reason} Keep both clearly scoped.`, "inferred", []);
      return;
    }
    const kind = opts.conflict_kind || "verified_contradiction";
    const tA = newestSourceTime(a);
    const tB = newestSourceTime(b);
    const newerSide =
      Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB
        ? tA > tB
          ? "a"
          : "b"
        : "unknown";
    const aApproved = Boolean(a.approved || a.manual_confirmed);
    const bApproved = Boolean(b.approved || b.manual_confirmed);
    const incompatibility =
      opts.incompatibility ||
      (kind === "possible_dependency"
        ? `“${a.title}” may depend on “${b.title}”, which is excluded or restricted.`
        : `“${a.title}” and “${b.title}” give incompatible instructions without separate phases, roles, or conditions.`);
    const sides = {
      a: {
        id: a.id,
        title: a.title,
        description: a.description,
        status: a.status,
        phase: a.phase || "",
        role: a.role || "",
        approved: aApproved,
        evidence: a.evidence || [],
      },
      b: {
        id: b.id,
        title: b.title,
        description: b.description,
        status: b.status,
        phase: b.phase || "",
        role: b.role || "",
        approved: bApproved,
        evidence: b.evidence || [],
      },
    };
    const trimOpt = (txt) => {
      const s = String(txt || "").trim();
      if (s.length <= 90) return s;
      return s.slice(0, 90).replace(/\s+\S*$/, "") + "…";
    };
    const aOptLabel = a.title.toLowerCase() === b.title.toLowerCase() ? trimOpt(a.description || a.title) : a.title;
    const bOptLabel = a.title.toLowerCase() === b.title.toLowerCase() ? trimOpt(b.description || b.title) : b.title;
    const cid = add(
      title,
      a.area,
      "conflicting",
      [...(a.evidence || []), ...(b.evidence || [])],
      `${a.description} / ${b.description}`,
      incompatibility,
      opts.question || `Should we keep “${aOptLabel}”, keep “${bOptLabel}”, or apply them to different phases or roles?`,
      "The choice changes scope, dependencies, and delivery.",
      null,
      {
        conflict_kind: kind,
        conflict_status: "unresolved",
        newer_side: newerSide,
        a_approved: aApproved,
        b_approved: bApproved,
        sides,
        incompatibility,
        affected_ids: [a.id, b.id],
      },
    );
    const ev = [...(a.evidence || []).slice(0, 1), ...(b.evidence || []).slice(0, 1)];
    const edgeMeta = cid ? { conflict_id: cid, conflict_kind: kind } : { conflict_kind: kind };
    link(a.id, b.id, "conflict", incompatibility, kind === "verified_contradiction" ? "confirmed" : "inferred", ev, edgeMeta);
    if (cid) {
      link(cid, a.id, "conflict", `Alternative A: ${a.title}`, "inferred", [], edgeMeta);
      link(cid, b.id, "conflict", `Alternative B: ${b.title}`, "inferred", [], edgeMeta);
    }
  }

  const confirmedByTitle = (title) => reqs.filter((r) => r.title === title && r.status === "confirmed");
  const sameEvidence = (a, b) => JSON.stringify(a?.evidence) === JSON.stringify(b?.evidence);
  const mentionsBoth = (r) => /\b(?:both|either)\b/i.test(r?.description || "");
  const isLoginMandatory = (r) =>
    /\b(?:must|required|need(?:s)?\s+to|mandatory|have\s+to)\s+(?:log\s?-?in|sign\s?-?in|create\s+an?\s+account)\b/i.test(r?.description || "") &&
    !/\b(?:not\s+mandatory|not\s+required|optional|mat\s+lagana|nahi\s+chahiye|zaroori\s+nahi|jaruri\s+nahi)\b/i.test(r?.description || "");
  const isNegatedLoginMention = (r) =>
    /\b(?:not\s+mandatory|not\s+required|optional|mat\s+lagana|nahi\s+chahiye|zaroori\s+nahi|jaruri\s+nahi|no\s+login|without\s+(?:logging\s+in|login))\b/i.test(r?.description || "");

  const loginReqs = confirmedByTitle("User login");
  const guestReqs = confirmedByTitle("Guest access");
  let addedLoginGuest = false;
  for (const guestReq of guestReqs) {
    if (addedLoginGuest || mentionsBoth(guestReq) || guestReq.polarity === "optional") continue;
    const loginCandidates = loginReqs.filter(
      (l) => !sameEvidence(l, guestReq) && l.polarity !== "optional" && !isNegatedLoginMention(l) && !mentionsBoth(l),
    );
    const loginReq = loginCandidates.find(isLoginMandatory) || loginCandidates[0] || null;
    if (!loginReq) continue;
    const diff = contextsClearlyDiffer(loginReq, guestReq);
    const loginCheckoutBoth =
      /\bcheck\s?out\b/i.test(loginReq.description || "") &&
      /\bcheck\s?out\b/i.test(guestReq.description || "");
    if (!diff.differs || loginCheckoutBoth) {
      conflict(loginReq, guestReq, "Login versus guest access", {
        conflict_kind: "verified_contradiction",
        force: loginCheckoutBoth && isLoginMandatory(loginReq),
        incompatibility: "One statement requires user sign-in while another asks for access without creating an account.",
        question: "Should users be required to sign in, use guest access only, or allow guest access for some actions and login for others?",
      });
      addedLoginGuest = true;
    }
  }
  // Also catch "check out as guests" (matched under Checkout) versus mandatory "must log in" (User login)
  if (!guestReqs.length && loginReqs.length) {
    const loginReq = loginReqs.find(isLoginMandatory) || null;
    const guestCheckoutReq = reqs.find(
      (r) =>
        r.status === "confirmed" &&
        (r.title === "Checkout" || r.title === "Online ordering") &&
        /\b(?:as\s+guests?|guest\s+check\s?-?out|without\s+(?:an?\s+)?account)\b/i.test(r.description || "") &&
        !mentionsBoth(r),
    );
    if (guestCheckoutReq && loginReq && !sameEvidence(guestCheckoutReq, loginReq)) {
      conflict(guestCheckoutReq, loginReq, "Login versus guest checkout", {
        conflict_kind: "verified_contradiction",
        force: true,
        incompatibility: "One statement allows guest checkout while another requires logging in before paying.",
        question: "Should checkout allow guests only, require login, or support both guest and registered checkout?",
      });
    }
  }
  const accRegReqs = confirmedByTitle("Account registration");
  let addedAccGuest = false;
  for (const accRegReq of accRegReqs) {
    if (addedAccGuest) break;
    for (const guestReq of guestReqs) {
      if (sameEvidence(accRegReq, guestReq) || accRegReq.polarity === "optional" || guestReq.polarity === "optional") continue;
      const bothCheckout =
        !mentionsBoth(guestReq) &&
        /\bcheck\s?out\b/i.test(accRegReq.description || "") &&
        /\bcheck\s?out\b/i.test(guestReq.description || "");
      conflict(accRegReq, guestReq, "Registered account versus guest checkout", {
        conflict_kind: "verified_contradiction",
        force: Boolean(bothCheckout),
        incompatibility: "One statement requires a registered account while another restricts access/checkout to guests only.",
        question: "Should checkout require a registered account, allow guest checkout only, or offer both options?",
      });
      addedAccGuest = true;
      break;
    }
  }
  for (const r of [...reqs]) {
    if (r.status === "excluded") {
      conflict(select(r.title), r, r.title, {
        conflict_kind: "verified_contradiction",
        incompatibility: `One statement includes “${r.title}” while another explicitly excludes it.`,
      });
    }
  }
  // Indirect dependency conflicts: separate order placement, account access, payment timing, and payment channel.
  // Checkout or ordering with offline settlement (counter, COD, pickup, reservation without prepayment) coexists cleanly with "no online payments".
  const OFFLINE_SETTLEMENT_RE =
    /\b(?:pay(?:ment)?\s+at\s+(?:the\s+)?counter|counter\s+payment|cash\s+on\s+delivery|\bcod\b|pay\s+(?:on|at)\s+(?:pickup|collection|arrival|delivery)|pickup\s+payment|offline\s+(?:payment|settlement)|without\s+prepayment|no\s+prepayment|pay\s+in\s+(?:cash|person|store)|reserv(?:e|ation)\s+without\s+(?:prepayment|paying))\b/i;
  const MANDATORY_ONLINE_PAY_RE =
    /\b(?:prepaid|pre[- ]?payment|paid\s+online|pay\s+online\s+(?:before|at)|must\s+be\s+paid\s+online|mandatory\s+online\s+pay|require(?:s|d)?\s+online\s+(?:pay|payment|prepay)|online\s+prepayment)\b/i;
  const allTextBlob = sources.map((s) => s.text || "").join("\n");
  const hasOfflineSettlement =
    OFFLINE_SETTLEMENT_RE.test(allTextBlob) ||
    reqs.some((r) => r.status === "confirmed" && OFFLINE_SETTLEMENT_RE.test(r.description || ""));

  const excludedPay = reqs.find((r) => r.title === "Online payment" && r.status === "excluded");
  const hasDirectPayConflict = excludedPay && reqs.some(
    (r) =>
      r.status === "conflicting" &&
      r.title === "Online payment" &&
      !contextsClearlyDiffer(r, excludedPay).differs,
  );
  if (excludedPay && !hasDirectPayConflict) {
    const prepaid = reqs.find(
      (r) =>
        r.status === "confirmed" &&
        MANDATORY_ONLINE_PAY_RE.test(r.description || "") &&
        !contextsClearlyDiffer(r, excludedPay).differs,
    );
    if (prepaid) {
      conflict(prepaid, excludedPay, "Prepaid or online ordering without online payment", {
        conflict_kind: "possible_dependency",
        incompatibility: `“${prepaid.title}” requires online prepayment, but online payment is excluded.`,
        question: "Will orders use cash on delivery / counter payment / invoice only, or should online payment be included?",
      });
    } else if (!hasOfflineSettlement) {
      // Bare checkout/ordering without payment timing specified: invite clarification WITHOUT creating a blocking conflict or gateway task!
      const bareCheckout = reqs.find(
        (r) =>
          r.status === "confirmed" &&
          (r.title === "Online ordering" || r.title === "Checkout") &&
          !contextsClearlyDiffer(r, excludedPay).differs,
      );
      if (bareCheckout && !bareCheckout.question) {
        bareCheckout.question = "Will customers pay offline (counter, pickup, or cash on delivery), or is online payment needed later?";
      }
    }
  }
  const excludedLogin = reqs.find((r) => r.title === "User login" && r.status === "excluded");
  const accountReg = select("Account registration");
  if (excludedLogin && accountReg) {
    conflict(accountReg, excludedLogin, "Account registration without user login", {
      conflict_kind: "possible_dependency",
      incompatibility: "Account registration usually requires user login, but user login is excluded.",
      question: "Should account registration be removed, or should users be allowed to sign in?",
    });
  }
  const offlineOnly = reqs.find((r) => r.status === "confirmed" && /\boffline only\b/i.test(r.description || ""));
  if (offlineOnly) {
    const onlineDep = reqs.find(
      (r) => r.status === "confirmed" && ["Online payment", "Online ordering"].includes(r.title),
    );
    if (onlineDep) {
      conflict(offlineOnly, onlineDep, "Offline-only constraint versus online feature", {
        conflict_kind: "possible_dependency",
        incompatibility: `“Offline only” may conflict with “${onlineDep.title}”.`,
        question: `How should “${onlineDep.title}” work under the offline-only constraint?`,
      });
    }
  }

  for (const area of ["timeline", "budget"]) {
    const values = reqs.filter((r) => r.area === area && r.status === "confirmed");
    if (values.length > 1) {
      let comparable;
      if (area === "budget") {
        // Skip relative deltas; if an explicit revised/final replacement exists in the same scope, mark prior initial/earlier items superseded instead of raising a false conflict!
        comparable = values.filter((v) => budgetMeta.get(v.id)?.kind !== "delta");
        const replacers = comparable.filter((v) => budgetMeta.get(v.id)?.kind === "replace");
        if (replacers.length) {
          for (const v of comparable) {
            const k = budgetMeta.get(v.id)?.kind;
            if (
              (k === "initial" || k === "absolute") &&
              replacers.some((rep) => rep.id !== v.id && !contextsClearlyDiffer(v, rep).differs)
            ) {
              v.status = "superseded";
              v.superseded_reason = "Superseded by a newer revised budget statement in the same scope.";
            }
          }
          comparable = comparable.filter((v) => v.status === "confirmed");
        }
      } else {
        // Separate start dates and milestones from launch/delivery deadlines, and let revised/final deadlines supersede initial ones in the same scope.
        comparable = values.filter((v) => {
          const k = timelineMeta.get(v.id) || "deadline";
          return k !== "start" && k !== "milestone";
        });
        const replacers = comparable.filter((v) => {
          const k = timelineMeta.get(v.id);
          return k === "revised" || k === "final";
        });
        if (replacers.length) {
          for (const v of comparable) {
            const k = timelineMeta.get(v.id);
            if (
              (k === "initial" || k === "deadline") &&
              replacers.some((rep) => rep.id !== v.id && !contextsClearlyDiffer(v, rep).differs)
            ) {
              v.status = "superseded";
              v.superseded_reason = "Superseded by a newer revised or final deadline in the same scope.";
            }
          }
          comparable = comparable.filter((v) => v.status === "confirmed");
        }
      }
      if (comparable.length < 2) continue;
      for (let i = 0; i < comparable.length; i++) {
        for (let j = i + 1; j < comparable.length; j++) {
          const a = comparable[i];
          const b = comparable[j];
          const valOf = (v) => {
            if (area === "budget") {
              const amt = budgetMeta.get(v.id)?.amount;
              if (amt) return `${amt.symbol}${amt.value}`;
            }
            const m = PATTERNS[area].exec(v.description) || /.+/.exec(v.description);
            return m ? m[0].toLowerCase() : "";
          };
          const va = valOf(a);
          const vb = valOf(b);
          if (va && vb && va !== vb) {
            conflict(a, b, `Different ${area} targets`, {
              conflict_kind: "verified_contradiction",
              incompatibility:
                area === "budget"
                  ? `Budget statements disagree (${va} vs ${vb}) without separate phases, roles, or cost periods.`
                  : `Timeline statements disagree (${va} vs ${vb}) without separate milestones or phases.`,
            });
          }
        }
      }
    }
  }

  // Technology / platform exclusivity conflicts (e.g., "WordPress only" vs "React custom build")
  const EXCLUSIVE_PLATFORMS = /\b(wordpress|shopify|webflow|react|angular|vue|next\.?js|django|flask|laravel|wix|squarespace|flutter)\b/gi;
  const techReqs = reqs.filter((r) => (r.area === "technical" || r.area === "constraints") && (r.status === "confirmed" || r.status === "excluded"));
  const getPlatforms = (txt) => [...new Set((String(txt || "").toLowerCase().match(EXCLUSIVE_PLATFORMS) || []).map((t) => t.replace(/\./g, "")))];
  for (let i = 0; i < techReqs.length; i++) {
    for (let j = i + 1; j < techReqs.length; j++) {
      const a = techReqs[i];
      const b = techReqs[j];
      if (a.id === b.id) continue;
      const pa = getPlatforms(a.description);
      const pb = getPlatforms(b.description);
      if (!pa.length || !pb.length) continue;
      const sharedPlat = pa.find((x) => pb.includes(x));
      if (sharedPlat && a.status !== b.status && (a.status === "excluded" || b.status === "excluded")) {
        conflict(a, b, `Platform conflict: ${sharedPlat}`, {
          conflict_kind: "verified_contradiction",
          incompatibility: `One statement requires “${sharedPlat}” while another excludes it.`,
          question: `Should we use ${sharedPlat} or exclude it from the technical stack?`,
        });
        continue;
      }
      if (a.status === "confirmed" && b.status === "confirmed") {
        const aExcl = EXCLUSIVE.test(a.description) || /\b(?:must\s+use|strictly|exclusively|instead)\b/i.test(a.description);
        const bExcl = EXCLUSIVE.test(b.description) || /\b(?:must\s+use|strictly|exclusively|instead)\b/i.test(b.description);
        const disjoint = pa.every((x) => !pb.includes(x));
        if (disjoint && (aExcl || bExcl)) {
          conflict(a, b, "Conflicting technology platforms", {
            conflict_kind: "verified_contradiction",
            incompatibility: `Incompatible platform preferences (${pa.join(", ")} vs ${pb.join(", ")}) in the same scope.`,
            question: `Which platform should govern this build: ${pa.join(", ")} or ${pb.join(", ")}?`,
          });
        }
      }
    }
  }

  // Quantity / capacity conflicts (e.g., "5 pages" vs "15 pages", "100 users" vs "1000 users")
  const QTY_RE = /\b(\d[\d,]*)\s*(pages?|screens?|users?|customers?|products?|items?|branches?|stores?|rooms?|seats?|languages?|templates?|forms?|roles?)\b/gi;
  const qtyItems = reqs.filter((r) => r.status === "confirmed" && r.area !== "budget" && r.area !== "timeline");
  const getQtyMap = (txt) => {
    const out = new Map();
    let m;
    QTY_RE.lastIndex = 0;
    while ((m = QTY_RE.exec(String(txt || ""))) !== null) {
      const unit = m[2].toLowerCase().replace(/s$/, "");
      const num = Number(m[1].replace(/,/g, ""));
      if (Number.isFinite(num) && num > 0 && !out.has(unit)) out.set(unit, num);
    }
    return out;
  };
  for (let i = 0; i < qtyItems.length; i++) {
    for (let j = i + 1; j < qtyItems.length; j++) {
      const a = qtyItems[i];
      const b = qtyItems[j];
      if (a.id === b.id) continue;
      if (JSON.stringify(a.evidence) === JSON.stringify(b.evidence)) continue;
      const qa = getQtyMap(a.description);
      const qb = getQtyMap(b.description);
      for (const [unit, va] of qa.entries()) {
        if (!qb.has(unit)) continue;
        const vb = qb.get(unit);
        if (va !== vb) {
          conflict(a, b, `Different ${unit} counts (${va} vs ${vb})`, {
            conflict_kind: "verified_contradiction",
            incompatibility: `Statements specify conflicting quantities for ${unit}s (${va} vs ${vb}) without separate phases or roles.`,
            question: `Should we plan for ${va} or ${vb} ${unit}s?`,
          });
          break;
        }
      }
    }
  }

  const presets = [
    ["Online payment", "Online ordering", "impact", "Payment choices may change the order flow and error handling."],
    ["Product catalogue", "Online ordering", "dependency", "Ordering may need product availability and pricing from the catalogue."],
    ["User login", "Account registration", "shared", "Both may share account data and validation rules."],
    ["Language support", "Feedback analysis", "impact", "Language coverage changes the feedback evaluation set."],
    ["Instagram campaign", "Lead generation", "impact", "Channel changes can affect lead capture and attribution."],
  ];
  for (const [a, b, kind, why] of presets) {
    const ra = select(a);
    const rb = select(b);
    if (ra && rb) link(ra.id, rb.id, kind, why);
  }

  // Keep valid core requirements confirmed while separating unresolved implementation decisions.
  if (withGaps) {
    const implChecks = [
      {
        feature: "Contact form",
        detailRe: /\b(?:fields?|name.*email|recipient|send to|spam|captcha|recaptcha|honeypot|confirmation message|thank you)\b/i,
        title: "Contact form implementation details",
        area: "functional",
        desc: "The contact form itself is confirmed, while specific fields, spam protection, and confirmation behavior remain open.",
        reason: "Implementation choices affect validation, spam prevention, and testing.",
        question: /\b(?:reach|send|sent)\b[^.!?।]{0,40}\b(?:inbox|email|address)\b|\binbox\b/i.test(text)
          ? "Which fields should the contact form collect, what exact inbox email address should receive submissions, and what spam protection or confirmation message is needed?"
          : "Which fields should the contact form collect, where should submissions be sent, and what spam protection or confirmation message is needed?",
      },
      {
        feature: "Online payment",
        detailRe: /\b(?:stripe|razorpay|upi|paypal|paytm|refund|currency|settlement|gst|invoice)\b/i,
        title: "Payment gateway & flow",
        area: "technical",
        desc: "Online payment is confirmed, while the gateway provider, supported methods, and refund/receipt rules remain open.",
        reason: "Gateway selection affects fees, compliance, and integration effort.",
        question: "Which payment gateway and methods (cards, UPI, wallets) should we integrate, and how should refunds or receipts work?",
      },
      {
        feature: "Bookings",
        detailRe: /\b(?:time slot|calendar|availability|cancellation|deposit|auto.?confirm|reminder)\b/i,
        title: "Booking rules & confirmations",
        area: "functional",
        desc: "Bookings are confirmed, while time slots, cancellation policy, deposits, and confirmations remain open.",
        reason: "Booking rules affect scheduling logic and customer notifications.",
        question: "What time slots, approval or cancellation rules, and confirmation notifications are needed for bookings?",
      },
      {
        feature: "User login",
        detailRe: /\b(?:email|phone|otp|sms|google sign|oauth|sso|2fa|role|admin|password reset)\b/i,
        title: "Login method & user roles",
        area: "functional",
        desc: "User login is confirmed, while the sign-in method (email, OTP, Google) and role permissions remain open.",
        reason: "Authentication method affects security, UX, and third-party services.",
        question: "How should users sign in (email/password, OTP, Google), and are there distinct roles or permissions?",
      },
      {
        feature: "WhatsApp integration",
        detailRe: /\b(?:\+?\d[\d\s-]{7,}\d|wa\.me|business\s+number|phone\s+number|mobile\s+number|whatsapp\s+number|same\s+number|existing\s+number|pre-?filled|greeting\s+message)\b|नंबर|नम्बर/i,
        title: "WhatsApp destination number & greeting",
        area: "functional",
        desc: "The WhatsApp button/chat feature is confirmed, while the destination business number and optional pre-filled greeting remain open.",
        reason: "Implementation requires the destination number before configuring the link.",
        question: "Which WhatsApp business number (and optional pre-filled greeting) should the button open?",
      },
    ];
    for (const check of implChecks) {
      const core = select(check.feature);
      const isDisputed = core
        ? reqs.some(
            (x) =>
              x.title === check.feature &&
              ["conflicting", "excluded", "inferred"].includes(x.status) &&
              !contextsClearlyDiffer(core, x).differs,
          ) || reqs.some(
            (x) =>
              x.status === "conflicting" &&
              (x.sides?.a?.id === core.id || x.sides?.b?.id === core.id),
          )
        : false;
      if (core && !isDisputed && !check.detailRe.test(text)) {
        const detailId = add(
          check.title,
          check.area,
          "unclear",
          [],
          check.desc,
          check.reason,
          check.question,
          "Leaving implementation details open may cause rework during build.",
          `impl_${core.id}`,
          { origin: "implementation_detail", parent_id: core.id, polarity: "included" },
        );
        if (detailId) {
          link(core.id, detailId, "dependency", `Implementation decisions for ${check.feature} remain open.`);
        }
      }
    }
  }

  if (reqs.some((r) => r.area === "timeline" && r.status === "confirmed")) {
    reqs = reqs.filter((r) => !(r.area === "timeline" && r.status === "unclear"));
  }

  if (outputs.length && objective) {
    const objReq = reqs.find((v) => v.id === objective);
    const objEvJson = objReq ? JSON.stringify(objReq.evidence) : "";
    for (const r of reqs) {
      if (r.status === "confirmed" && r.area === "features" && JSON.stringify(r.evidence) === objEvJson) {
        link(
          r.id,
          outputs[0].id,
          "delivery",
          "The client described this feature with the output. Changing it may affect delivery.",
        );
      }
      if (r.area === "timeline" && (r.status === "unclear" || r.status === "confirmed")) {
        link(
          r.id,
          outputs[0].id,
          "impact",
          "A change to the launch date may affect handover scheduling.",
        );
      }
    }
  }

  if (withGaps) {
    const areas = new Set(
      reqs.filter((r) => r.status === "confirmed" || r.status === "unclear").map((r) => r.area),
    );
    let gaps = ["objectives", "audience", "budget", "timeline", "acceptance", "constraints", "responsibilities"];
    if (!areas.has("features") && !areas.has("scope") && !areas.has("functional")) {
      gaps.push("scope");
    }
    if (!outputs.length) gaps.push("deliverables");
    if (roles["Website"] || roles["Mobile app"]) {
      gaps.push("technical");
      const needsAccessDecision =
        Boolean(roles["Mobile app"]) ||
        reqs.some((r) =>
          ["Online ordering", "Shopping cart", "Checkout", "Bookings", "Inventory", "Reporting"].includes(r.title),
        ) ||
        /\b(?:portal|dashboard|member(?:ship)?|subscriber|customer\s+area|profile|sign[ -]?in|sign[ -]?up|log\s?in|account|auth(?:entication)?|order(?:ing)?|cart|checkout|book(?:ing)?|admin\s+panel)\b/i.test(
          text,
        );
      if (
        needsAccessDecision &&
        !reqs.some((r) => ["User login", "Guest access", "Account registration"].includes(r.title))
      ) {
        gaps.push("access");
      }
    }
    if (roles["AI & machine learning"]) {
      gaps.push("data", "format");
      if (!areas.has("acceptance")) {
        gaps = gaps.filter((g) => g !== "acceptance");
        gaps.push("evaluation");
      }
    }
    if (roles["Marketing"] && !areas.has("acceptance")) {
      gaps.push("channel");
    }
    const areaMap = {
      data: "technical",
      format: "deliverables",
      access: "functional",
      evaluation: "acceptance",
      channel: "acceptance",
    };
    for (const key of gaps) {
      const [title, question, reason] = GAPS[key];
      if (areas.has(key) || select(title)) continue;
      const gap = add(title, areaMap[key] || key, "missing", [], reason, reason, question, "", "gap_" + key);
      if ((key === "budget" || key === "timeline") && outputs.length && gap) {
        link(gap, outputs[0].id, "impact", `A change in ${key} may affect what can be delivered.`);
      }
    }
    if (!outputs.length && objective) {
      outputs.push({
        id: "d" + objective,
        title: "Project handover",
        related: objective,
        description: reqs[0].description,
        status: "proposed",
      });
    }
  }

  // Generate actionable deliverables linked to stable requirement IDs without duplicates.
  const deliverableTitles = {
    "WhatsApp integration": ["WhatsApp integration", "Configure and test the WhatsApp button/chat link with the target business number."],
    "Online ordering": ["Online ordering flow", "Implement order placement, confirmation, and error states."],
    "Product catalogue": ["Product catalogue", "Build browsable listing views with pricing and availability."],
    "Online payment": ["Payment integration", "Integrate the chosen payment gateway and verify payment callbacks."],
    "Contact form": ["Contact form & notifications", "Build the contact form with validation, spam protection, and submission routing."],
    Bookings: ["Booking system", "Implement booking flow, availability, and confirmation notifications."],
    "User login": ["User authentication", "Implement secure sign-in, session management, and password/OTP flow."],
    "Account registration": ["Account registration", "Build account sign-up and validation flow."],
    "Shopping cart": ["Shopping cart", "Implement cart add/update/remove functionality."],
    Checkout: ["Checkout flow", "Implement checkout steps and order summary."],
    Reporting: ["Reports & dashboard", "Build the requested reporting/dashboard views."],
    Inventory: ["Inventory management", "Implement stock tracking and low-stock updates."],
    Notifications: ["Notifications setup", "Configure requested user/admin notifications."],
    Search: ["Search functionality", "Implement search filtering and results display."],
    "Language support": ["Multilingual support", "Configure and verify requested language support across views."],
  };
  const existingDelivTitles = new Set(outputs.map((d) => d.title.toLowerCase().trim()));
  const payReq = reqs.find((x) => x.title === "Online payment" && x.status !== "rejected");
  const conflictBlockedIds = new Set();
  for (const r of reqs) {
    if (r.status === "conflicting") {
      conflictBlockedIds.add(r.id);
      if (r.sides?.a?.id) conflictBlockedIds.add(r.sides.a.id);
      if (r.sides?.b?.id) conflictBlockedIds.add(r.sides.b.id);
    }
  }
  for (const r of reqs) {
    if (r.status === "excluded" || r.status === "rejected" || r.status === "missing") continue;
    const spec = deliverableTitles[r.title];
    if (!spec) continue;
    const [dTitle, dDesc] = spec;
    const normTitle = dTitle.toLowerCase().trim();
    if (existingDelivTitles.has(normTitle)) continue;
    existingDelivTitles.add(normTitle);
    const relatedReqs = [r.id];
    if (
      (r.title === "Checkout" || r.title === "Online ordering") &&
      payReq &&
      payReq.id !== r.id &&
      /\b(?:prepaid|pay online|advance.*online|online payment)\b/i.test(r.description || "")
    ) {
      relatedReqs.push(payReq.id);
    }
    const did = "df_" + r.id;
    const isBlocked = relatedReqs.some((id) => conflictBlockedIds.has(id) || reqs.find((x) => x.id === id)?.status === "conflicting");
    const dStatus = isBlocked ? "blocked" : r.status === "confirmed" ? "confirmed" : "proposed";
    outputs.push({
      id: did,
      title: dTitle,
      description: dDesc,
      related: r.id,
      related_reqs: relatedReqs,
      status: dStatus,
      scope_status: dStatus,
    });
    for (const rid of relatedReqs) {
      link(rid, did, "delivery", `This deliverable implements “${r.title}”. Changes may affect delivery.`, "inferred", []);
    }
  }

  const perspectives = buildRolePerspectives(reqs, roles, text, domain);

  let title = domain !== "Other" ? `${domain} project` : reqs[0].description.slice(0, 54);
  if (domain !== "Other") {
    const subjectMatch =
      /\b(?:bakery|cafe|coffee shop|restaurant|clinic|hospital|salon|gym|school|store|shop|studio|agency|inventory|sales|hr|delivery|booking|travel|real estate|clinic|pharmacy|hotel)\b/i.exec(
        text,
      );
    const kindWord = domain === "Website" ? "website" : domain === "Mobile app" ? "mobile app" : domain.toLowerCase();
    if (subjectMatch) {
      const subj = subjectMatch[0][0].toUpperCase() + subjectMatch[0].slice(1).toLowerCase();
      title = `${subj} ${kindWord}`;
    } else if (/\bdashboard\b/i.test(text)) {
      title = `${domain} dashboard`;
    } else if (/\bcampaign\b/i.test(text)) {
      title = `${domain} campaign`;
    } else if (/\bportal\b/i.test(text)) {
      title = `${domain} portal`;
    }
  }
  title = title.trim().slice(0, 60);
  return {
    title,
    domain: Object.keys(roles).join(", ").slice(0, 180),
    requirements: reqs,
    paragraphs: [],
    relationships: edges,
    perspectives: perspectives.slice(0, 6),
    deliverables: outputs,
  };
}

const ROLE_AREA_MAP = {
  "Frontend Developer": ["functional", "features", "technical", "quality"],
  "Backend Developer": ["technical", "features", "dependencies", "functional"],
  "UI/UX Designer": ["quality", "audience", "features"],
  "QA Engineer": ["acceptance", "quality", "functional", "features"],
  "Security Specialist": ["functional", "constraints", "technical", "features"],
  "Mobile Developer": ["technical", "features", "quality", "functional"],
  "AI Engineer": ["technical", "deliverables", "acceptance", "features"],
  "Data Scientist": ["technical", "acceptance", "objectives"],
  "Machine Learning Engineer": ["technical", "constraints", "deliverables"],
  "Digital Marketing Specialist": ["objectives", "audience", "features", "deliverables"],
  "Market Researcher": ["audience", "objectives"],
  "Content Strategist": ["features", "deliverables", "responsibilities", "audience"],
  "Brand Strategist": ["quality", "audience", "objectives"],
  "Healthcare Specialist": ["functional", "responsibilities", "constraints", "scope"],
  "Privacy Specialist": ["constraints", "functional", "responsibilities", "technical"],
  "Art Director": ["quality", "audience", "deliverables"],
  "Graphic Designer": ["deliverables", "quality", "responsibilities"],
  "Data Analyst": ["technical", "features", "deliverables", "objectives"],
  "Data Engineer": ["technical", "dependencies", "constraints"],
  "Product Manager": ["objectives", "scope", "features", "timeline"],
  "Operations Specialist": ["responsibilities", "timeline", "constraints", "dependencies"],
  "Financial Specialist": ["budget", "constraints", "scope"],
  Researcher: ["objectives", "audience", "acceptance"],
  "Research Coordinator": ["responsibilities", "timeline", "deliverables"],
  "Learning Designer": ["audience", "objectives", "features", "deliverables"],
  "Project Lead": ["objectives", "timeline", "budget", "responsibilities", "scope"],
  "Domain Specialist": ["constraints", "acceptance", "scope", "responsibilities"],
};

const ROLE_KEYWORDS_MAP = {
  "Frontend Developer": /\b(?:pages?|responsive|mobile|whatsapp|form|navigation|search|menu|layout|screen|hindi|multilingual|language|ui|ux|design|checkout|cart|catalogue)\b|पेज|मोबाइल|हिंदी|फ़ॉर्म|डिज़ाइन/i,
  "Backend Developer": /\b(?:payment|prepaid|checkout|database|api|login|auth|registration|booking|order|inventory|notification|webhook|server|hosting|backend|integration|gateway|phase)\b|पेमेंट|बुकिंग|ऑर्डर|लॉगिन/i,
  "UI/UX Designer": /\b(?:modern|clean|sleek|minimal|stylish|trendy|design|layout|navigation|mobile|responsive|audience|families|students|patients|visitors|touch|user flow|menu|whatsapp)\b|डिज़ाइन|मॉडर्न|आकर्षक|परिवारों|छात्रों|मरीज़ों|मरीजों/i,
  "QA Engineer": /\b(?:payment|prepaid|checkout|booking|order|login|admin|visitor|form|mobile|browser|hindi|language|phase|acceptance|test|verify|whatsapp|notification|conflict)\b|जांच|टेस्ट|पेमेंट|बुकिंग/i,
  "Security Specialist": /\b(?:login|auth|admin|visitor|password|otp|payment|prepaid|card|upi|patient|clinic|hospital|personal|privacy|role|permission|access|data|secure|security|account)\b|लॉगिन|पेमेंट|डेटा|सुरक्षा|मरीज|मरीज़/i,
  "Mobile Developer": /\b(?:mobile|android|ios|app|phone|tablet|touch|push|offline|gps|notification)\b|ऐप|मोबाइल/i,
  "AI Engineer": /\b(?:ai|llm|chatbot|gpt|gemini|model|prompt|bot|agent|nlp|automation)\b|एआई|चैटबॉट/i,
  "Data Scientist": /\b(?:data|dataset|evaluation|metric|accuracy|analytics|forecast|model|survey|insight)\b/i,
  "Machine Learning Engineer": /\b(?:ml|machine learning|deployment|latency|pipeline|model|inference|gpu|training)\b/i,
  "Digital Marketing Specialist": /\b(?:instagram|social media|campaign|leads?|seo|ads?|marketing|conversion|promotion|whatsapp|enquiry|inquiry|reach|traffic)\b|मार्केटिंग|इंस्टाग्राम/i,
  "Market Researcher": /\b(?:audience|segment|families|students|customers|buyers|patients|survey|research|target|delhi|local)\b|परिवारों|छात्रों|ग्राहकों/i,
  "Content Strategist": /\b(?:photo|photos|image|images|content|copy|text|hindi|english|hinglish|language|video|blog|page|messaging|client provides|logo|banner)\b|फोटो|फ़ोटो|सामग्री|हिंदी/i,
  "Brand Strategist": /\b(?:modern|premium|brand|branding|logo|voice|positioning|tone|identity|stylish|clean|audience|families)\b|ब्रांड|लोगो|डिज़ाइन/i,
  "Healthcare Specialist": /\b(?:health|patient|hospital|clinic|doctor|appointment|care|medical|pharmacy|prescription)\b|मरीज|मरीज़|अस्पताल|डॉक्टर|क्लिनिक/i,
  "Privacy Specialist": /\b(?:patient|health|clinic|hospital|personal|data|privacy|consent|record|login|account|photo|security)\b|मरीज|मरीज़|डेटा|निजता/i,
  "Art Director": /\b(?:logo|branding|modern|clean|visual|poster|style|color|colour|aesthetic|photo|illustration|theme)\b|लोगो|फोटो|फ़ोटो|डिज़ाइन/i,
  "Graphic Designer": /\b(?:logo|poster|brochure|banner|photo|image|format|print|svg|png|illustration|brand)\b|लोगो|पोस्टर|फोटो|फ़ोटो/i,
  "Data Analyst": /\b(?:analytics|dashboard|report|reporting|metric|kpi|chart|export|csv|refresh|tracking)\b|डैशबोर्ड|रिपोर्ट/i,
  "Data Engineer": /\b(?:data|database|pipeline|etl|warehouse|sync|source|csv|api|refresh|migration)\b/i,
  "Product Manager": /\b(?:phase|mvp|scope|feature|priority|launch|timeline|budget|audience|enquiry|booking|checkout)\b|चरण|फेज|फेज़|बजट/i,
  "Operations Specialist": /\b(?:delivery|booking|order|inventory|staff|admin|photo|handover|process|workflow|vendor|timeline|launch|responsib)\b|फोटो|फ़ोटो|डिलीवरी|ज़िम्मेदारी/i,
  "Financial Specialist": /\b(?:budget|cost|price|₹|rs\.?|inr|\$|usd|€|£|payment|prepaid|checkout|gst|tax|invoice|phase|advance|deposit|quote)\b|बजट|रुपये|पेमेंट/i,
  Researcher: /\b(?:survey|study|research|sampling|method|interview|participant|data|report)\b/i,
  "Research Coordinator": /\b(?:survey|study|schedule|participant|collection|timeline|handover|field)\b/i,
  "Learning Designer": /\b(?:course|school|student|teacher|training|education|lesson|quiz|certificate|parent|learner)\b|स्कूल|छात्र|शिक्षक/i,
  "Project Lead": /\b(?:budget|timeline|launch|phase|scope|conflict|handover|deliverable|responsib|deadline|client|photo)\b|बजट|तारीख|डिलीवरी|फोटो/i,
  "Domain Specialist": /\b(?:compliance|standard|policy|clinic|hospital|school|hotel|travel|finance|legal|constraint|phase)\b/i,
};

function summarizeRoleProjectLabel(domain, text) {
  const firstDomain = String(domain || "Other").split(",")[0].trim();
  const subjMatch = /\b(bakery|cafe|coffee shop|restaurant|clinic|hospital|salon|gym|school|store|shop|studio|agency|inventory|sales|hr|delivery|booking|travel|real estate|pharmacy|hotel|coaching|tuition)\b/i.exec(String(text || ""));
  if (subjMatch) {
    const subj = subjMatch[1].toLowerCase();
    const kind = firstDomain === "Website" ? "website" : firstDomain === "Mobile app" ? "mobile app" : firstDomain === "Other" ? "project" : firstDomain.toLowerCase();
    return `${subj} ${kind}`;
  }
  if (firstDomain && firstDomain !== "Other") return `${firstDomain.toLowerCase()} project`;
  return "project";
}

function conciseReqLabel(r) {
  if (!r) return "";
  const phase = r.phase ? ` (${r.phase})` : "";
  return `${r.title}${phase}`;
}

function buildRoleFinding(role, focus, projectCtx) {
  if (!focus) return "";
  const label = conciseReqLabel(focus);
  const audienceNote = projectCtx.audience ? ` for ${projectCtx.audience}` : "";

  if (focus.status === "conflicting") {
    const detail = focus.incompatibility || focus.reason || focus.description;
    const roleHint =
      /Backend|Security|QA/.test(role)
        ? "Confirm which rule governs implementation before building dependent flows."
        : /Financial|Product|Project Lead/.test(role)
          ? "Resolve this trade-off before locking scope, estimates, or handover commitments."
          : "Get one clear decision before finalizing this part of the design or plan.";
    return `Active conflict on ${label}: ${detail} ${roleHint}`;
  }

  if (focus.status === "excluded") {
    return `${label} is excluded from scope — verify ${
      /Backend|QA|Security/.test(role)
        ? "no dependent endpoints, checks, or UI triggers remain scheduled"
        : /Financial/.test(role)
          ? "quotes and payment assumptions do not include it"
          : "designs, copy, and handover items leave it out"
    }.`;
  }

  if (focus.status === "missing" || focus.status === "unclear" || focus.status === "inferred") {
    const q = focus.question ? focus.question.replace(/\s+/g, " ").trim() : focus.description;
    const tag = focus.status === "inferred" ? "Assumption to verify" : focus.status === "missing" ? "Missing detail" : "Needs clarification";
    return `${tag} (${label}): ${q}`;
  }

  // Confirmed requirement — frame concretely for this role instead of echoing raw text only
  const desc = String(focus.description || "").replace(/\s+/g, " ").trim();
  if (/UI\/UX|Art Director|Graphic Designer|Brand/.test(role)) {
    return `Design around confirmed ${label}${audienceNote}: ${desc}`;
  }
  if (/QA Engineer/.test(role)) {
    return `Include acceptance checks for ${label}${audienceNote}: ${desc}`;
  }
  if (/Security|Privacy/.test(role)) {
    return `Review access boundaries and data handling for ${label}: ${desc}`;
  }
  if (/Financial/.test(role)) {
    return `Anchor scope and cost tracking to ${label}: ${desc}`;
  }
  if (/Operations|Project Lead/.test(role)) {
    return `Track delivery ownership and dependencies for ${label}: ${desc}`;
  }
  if (/Content Strategist/.test(role)) {
    return `Align copy, assets, and language checks with ${label}${audienceNote}: ${desc}`;
  }
  return `Account for confirmed ${label}${audienceNote}: ${desc}`;
}

export function buildRolePerspectives(reqs = [], roles = {}, projectText = "", domain = "") {
  const active = (reqs || []).filter((r) => r && r.status !== "rejected");
  if (!active.length) return [];

  const allText = projectText || active.map((r) => `${r.title} ${r.description}`).join(" ");
  const audienceReq = active.find((r) => r.area === "audience" && r.status === "confirmed");
  const audienceClean = audienceReq
    ? String(audienceReq.description || "")
        .replace(/^(?:this project is intended for|target audience(?:\s*is)?|audience\s*:?|for)\s+/i, "")
        .replace(/[.!?।]+$/g, "")
        .trim()
        .slice(0, 60)
    : "";
  const phaseLabels = [...new Set(active.map((r) => r.phase).filter(Boolean))];
  const projectLabel = summarizeRoleProjectLabel(domain, allText);
  const projectCtx = { audience: audienceClean, phases: phaseLabels, projectLabel };

  const candidates = [];
  const seenRole = new Set();
  for (const [specialty, group] of Object.entries(roles || {})) {
    for (const [role, baseWhy] of Object.entries(group || {})) {
      if (seenRole.has(role)) continue;
      seenRole.add(role);
      const areas = ROLE_AREA_MAP[role] || [];
      const kw = ROLE_KEYWORDS_MAP[role] || null;
      const scoredReqs = active
        .map((r) => {
          const hay = `${r.title || ""} ${r.description || ""} ${r.incompatibility || ""} ${r.conditions || ""}`;
          const areaHit = areas.includes(r.area);
          const kwHit = Boolean(kw && kw.test(hay));
          let s = 0;
          if (areaHit) s += 2;
          if (kwHit) s += 3;
          if (r.status === "conflicting" && (areaHit || kwHit)) s += 5;
          else if (["unclear", "missing", "inferred"].includes(r.status) && (areaHit || kwHit)) s += 3;
          else if (r.status === "excluded" && (areaHit || kwHit)) s += 2;
          return { r, score: s, areaHit, kwHit };
        })
        .sort((a, b) => b.score - a.score);

      const matched = scoredReqs.filter((x) => x.score > 0);
      if (!matched.length) continue;

      const totalScore =
        matched.slice(0, 3).reduce((acc, x) => acc + x.score, 0) +
        (matched.some((x) => x.r.status === "conflicting") ? 3 : 0);

      candidates.push({
        role,
        specialty,
        baseWhy: String(baseWhy || "Review project requirements").replace(/[. ]+$/g, ""),
        matched: matched.map((x) => x.r),
        score: totalScore,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected = candidates.slice(0, 6);
  const usedFocusIds = new Set();
  const perspectives = [];

  for (const c of selected) {
    // Prefer a distinct focus requirement per role so cards do not repeat verbatim.
    const focus = c.matched.find((r) => !usedFocusIds.has(r.id)) || c.matched[0];
    if (!focus) continue;
    usedFocusIds.add(focus.id);

    const relatedReqs = [focus, ...c.matched.filter((r) => r.id !== focus.id)].slice(0, 3);
    const namedTopics = [...new Set(relatedReqs.map((r) => conciseReqLabel(r)).filter(Boolean))].slice(0, 2);
    const topicPhrase = namedTopics.length ? ` — especially ${namedTopics.join(" and ")}` : "";
    const phaseNote = phaseLabels.length ? ` across ${phaseLabels.join(" & ")}` : "";
    const why = `${c.baseWhy} for this ${projectLabel}${phaseNote}${topicPhrase}.`;
    const finding = buildRoleFinding(c.role, focus, projectCtx);

    perspectives.push({
      name: c.role,
      why,
      finding,
      related: relatedReqs.map((r) => r.id),
    });
  }

  return perspectives;
}

export function analyse(p) {
  const sources = context(p);
  if (!sources.length) {
    throw new Problem("Add a project request or attachment first.");
  }
  const result = offline(sources);
  result.engine = "Local rules";
  return ground(result, sources);
}

export async function analyseHybrid(p, { canTryGemini, analyseWithGemini }) {
  const sources = context(p);
  if (!sources.length) {
    throw new Problem("Add a project request or attachment first.");
  }
  if (canTryGemini(p)) {
    const prev = (p.analysis?.requirements || []).map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
    }));
    const approved = (p.changes || []).filter((v) => v.decision === "approved");
    const roleGuides = guides(sources.map((s) => s.text || "").join(" "));
    const aiResult = await analyseWithGemini(sources, prev, approved, roleGuides);
    if (aiResult.ok && aiResult.data && Array.isArray(aiResult.data.requirements) && aiResult.data.requirements.length > 0) {
      try {
        aiResult.data.fallback_reason = "";
        return ground(aiResult.data, sources);
      } catch {
        // Fall through silently to Local rules if grounding rejects unexpected model data.
      }
    }
    const local = offline(sources);
    local.engine = "Local rules";
    local.fallback_reason = "";
    return ground(local, sources);
  }
  const result = offline(sources);
  result.engine = "Local rules";
  result.fallback_reason = "";
  return ground(result, sources);
}

export function memory(p) {
  const sources = context(p);
  if (!sources.length || !sources.some((s) => (s.text || "").trim())) {
    return [{}, []];
  }
  let a;
  try {
    a = p.dirty || !p.analysis ? ground(offline(sources), sources) : p.analysis;
  } catch (err) {
    if (err instanceof Problem) {
      return [
        {
          "Project name": [{ text: p.title }],
          Summary: [{ text: "Run analysis to summarize this material." }],
        },
        [],
      ];
    }
    throw err;
  }
  const items = {
    "Project name": [{ text: p.title }],
    "Project type": [{ text: `${a.domain} · estimated` }],
  };
  const hints = [];
  const labelMap = {
    objectives: "Objective",
    features: "Features",
    technical: "Technical requirements",
    audience: "Target audience",
  };
  const answeredTopics = new Set();
  for (const s of sources) {
    if (s.hint) {
      answeredTopics.add(`gap_${s.hint}`);
      answeredTopics.add(s.hint);
    }
  }
  const closedQuestions = (p.questions || []).filter((q) =>
    ["answered", "manually_closed", "removed"].includes(q.status),
  );
  const closedReqIds = new Set(closedQuestions.map((q) => q.related).filter(Boolean));
  const normHint = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim();
  const suppressedTexts = new Set([
    ...closedQuestions.map((q) => normHint(q.text)),
    ...sources.filter((s) => s.kind === "suggestion").map((s) => normHint(s.text)),
  ]);
  const coveredAreas = new Set(
    (a.requirements || [])
      .filter((r) => ["confirmed", "excluded", "conflicting"].includes(r.status))
      .map((r) => r.area),
  );
  const confirmedFeatures = new Set(
    (a.requirements || [])
      .filter((r) => r.status === "confirmed" && r.area === "features")
      .map((r) => normHint(r.title)),
  );
  const reqById = new Map((a.requirements || []).map((r) => [r.id, r]));
  const blockedIds = new Set();
  for (const r of a.requirements || []) {
    if (r.status === "conflicting") {
      blockedIds.add(r.id);
      if (r.sides?.a?.id) blockedIds.add(r.sides.a.id);
      if (r.sides?.b?.id) blockedIds.add(r.sides.b.id);
    }
  }
  const priorityScore = (r) => {
    if (r.status === "conflicting") return 0;
    if (r.origin === "implementation_detail") return 1;
    const areaRank = {
      budget: 2,
      timeline: 2,
      scope: 3,
      audience: 3,
      technical: 3,
      functional: 3,
      deliverables: 4,
      responsibilities: 4,
      constraints: 5,
      acceptance: 5,
      objectives: 4,
    };
    return areaRank[r.area] ?? 6;
  };
  const seenHints = new Set();
  const candidates = [];
  for (const r of a.requirements || []) {
    const qText = (r.question || r.title || "").trim();
    const qNorm = normHint(qText);
    const isImplDetail = r.origin === "implementation_detail" && r.status === "unclear";
    const isMissingGap = r.status === "missing" && !coveredAreas.has(r.area);
    const asksConfirmedFeature =
      r.status !== "missing" &&
      !isImplDetail &&
      /^should we include\b|^do we need\b|^would you like\b/i.test(qText) &&
      confirmedFeatures.has(normHint(r.title));
    if (
      (isMissingGap || isImplDetail) &&
      !asksConfirmedFeature &&
      !(p.dismissed || []).includes(r.id) &&
      !answeredTopics.has(r.id) &&
      !closedReqIds.has(r.id) &&
      qNorm &&
      !seenHints.has(qNorm) &&
      !suppressedTexts.has(qNorm)
    ) {
      seenHints.add(qNorm);
      candidates.push({
        id: r.id,
        text: qText,
        rank: priorityScore(r),
        kind: isImplDetail ? "implementation_detail" : "gap",
        related: r.parent_id || r.id,
      });
    }
    if (!["confirmed", "excluded", "unclear"].includes(r.status)) continue;
    if ((r.status === "confirmed" || r.status === "excluded") && blockedIds.has(r.id)) continue;
    let label = labelMap[r.area] || (r.area ? r.area[0].toUpperCase() + r.area.slice(1) : "General");
    if (r.status === "excluded") label = "Exclusions";
    let text = r.area === "features" ? r.title : (r.description || "").slice(0, 240);
    if (r.polarity === "optional") text += " · optional";
    if (r.status === "unclear") text += " · unclear";
    if (!items[label]) items[label] = [];
    if (!items[label].some((item) => item.text === text)) {
      items[label].push({
        text,
        evidence: r.evidence && r.evidence.length ? r.evidence[0] : null,
      });
    }
  }
  for (const d of a.deliverables || p.deliverables || []) {
    if (d.status !== "confirmed" || d.superseded || d.needs_review) continue;
    const suppIds = Array.isArray(d.related_reqs) && d.related_reqs.length ? d.related_reqs : d.related ? [d.related] : [];
    if (suppIds.length) {
      const blockedOrDead = suppIds.some((id) => {
        const linked = reqById.get(id);
        return !linked || linked.status === "excluded" || linked.status === "rejected" || blockedIds.has(linked.id);
      });
      if (blockedOrDead) continue;
    }
    if (!items.Deliverables) items.Deliverables = [];
    const linked = (a.requirements || []).find((r) => r.id === d.related && r.evidence?.length);
    items.Deliverables.push({
      text: d.title,
      evidence: linked ? linked.evidence[0] : null,
    });
  }
  candidates.sort((x, y) => x.rank - y.rank);
  for (const c of candidates.slice(0, 5)) {
    hints.push({ id: c.id, text: c.text, kind: c.kind, related: c.related });
  }
  return [items, hints];
}

/**
 * Transparent readiness calculation over relevant project areas, unresolved decisions,
 * missing information, and active blocking conflicts. Avoids double-counting and caps
 * score whenever any blocking conflict exists.
 */
export function computeReadiness(p) {
  const a = p.analysis || {};
  const reqs = (a.requirements || []).filter((r) => r.status !== "rejected" && r.status !== "superseded" && r.status !== "resolved");
  const questions = (p.questions || []).filter((q) => q.status !== "removed");
  const questionByReq = new Map();
  for (const q of questions) {
    if (q.related && !questionByReq.has(q.related)) questionByReq.set(q.related, q);
  }

  // Treat unsupported confirmed items (no evidence, no manual/approved confirmation) as unclear
  // so ungrounded claims never create false completeness.
  const effectiveStatusOf = (r) => {
    if (r.status === "missing") return "missing";
    if (r.status === "conflicting") return "conflicting";
    if (r.status === "excluded") return "defined";
    if (r.status === "confirmed") {
      const hasSupport =
        (Array.isArray(r.evidence) && r.evidence.length > 0) ||
        Boolean(r.manual_confirmed || r.approved || r.manual);
      return hasSupport ? "defined" : "unclear";
    }
    return "unclear";
  };

  const areaBuckets = new Map();
  for (const r of reqs) {
    const key = r.area || "scope";
    const eff = effectiveStatusOf(r);
    if (!areaBuckets.has(key)) areaBuckets.set(key, { status: eff, reqs: [r] });
    else {
      const bucket = areaBuckets.get(key);
      bucket.reqs.push(r);
      if (
        eff === "conflicting" ||
        (eff === "missing" && bucket.status !== "conflicting") ||
        (eff === "unclear" && bucket.status === "defined")
      ) {
        bucket.status = eff;
      }
    }
  }

  const activeDelivs = (p.deliverables || []).filter((d) => {
    if (!d || d.status === "rejected" || d.superseded) return false;
    const suppIds = Array.isArray(d.related_reqs) && d.related_reqs.length ? d.related_reqs : d.related ? [d.related] : [];
    if (suppIds.length && !d.manual) {
      const linked = suppIds.map((id) => reqs.find((r) => r.id === id)).filter(Boolean);
      if (!linked.length || linked.every((r) => r.status === "excluded")) return false;
    }
    return true;
  });
  if (activeDelivs.length && !areaBuckets.has("deliverables")) {
    const hasBlockedDeliv = activeDelivs.some((d) => d.status === "blocked");
    const allConfirmedDeliv = activeDelivs.every((d) => d.status === "confirmed" && !d.needs_review);
    areaBuckets.set("deliverables", {
      status: hasBlockedDeliv ? "conflicting" : allConfirmedDeliv ? "defined" : "unclear",
      reqs: [],
      deliverables: activeDelivs,
    });
  }

  const areaMap = {};
  for (const [k, b] of areaBuckets.entries()) areaMap[k] = b.status;

  const areaKeys = Object.keys(areaMap);
  const totalAreas = Math.max(areaKeys.length, 1);
  const definedCount = areaKeys.filter((k) => areaMap[k] === "defined").length;
  const missingAreas = areaKeys.filter((k) => areaMap[k] === "missing");
  const unclearAreas = areaKeys.filter((k) => areaMap[k] === "unclear");
  const conflictAreas = areaKeys.filter((k) => areaMap[k] === "conflicting");

  const missingReqs = reqs.filter((r) => r.status === "missing");
  const unclearReqs = reqs.filter((r) => r.status === "unclear" || (r.status === "confirmed" && effectiveStatusOf(r) === "unclear"));
  const inferredReqs = reqs.filter((r) => r.status === "inferred");
  const conflictReqs = reqs.filter((r) => r.status === "conflicting");
  const uniqueOpenConflictIds = new Set(conflictReqs.map((r) => r.id));
  const pendingChanges = (p.changes || []).filter((c) => c.decision === "pending");
  const pendingConflictChanges = pendingChanges.filter(
    (c) => c.conflict === true || (c.conflict_id && uniqueOpenConflictIds.has(c.conflict_id)),
  );
  const pendingProposalChanges = pendingChanges.filter((c) => !pendingConflictChanges.includes(c));
  // Count unique open conflict records plus genuinely NEW contradicting proposals not already represented by an open conflict.
  const unrepresentedConflictProposals = pendingConflictChanges.filter((c) => {
    if (c.conflict_id && uniqueOpenConflictIds.has(c.conflict_id)) return false;
    if (
      c.related &&
      conflictReqs.some(
        (r) =>
          r.id === c.related ||
          r.sides?.a?.id === c.related ||
          r.sides?.b?.id === c.related ||
          (r.area && c.area && r.area === c.area),
      )
    ) {
      return false;
    }
    return c.reply_classification === "contradicts_decision";
  });
  const activeConflicts = uniqueOpenConflictIds.size + unrepresentedConflictProposals.length;

  // Equal weight per relevant area — deductions reconcile directly with (100 - rawScore).
  const areaShare = 100 / totalAreas;
  const rawScore = Math.round((definedCount / totalAreas) * 100);
  const totalAreaGap = 100 - rawScore;

  // Allocate exact area gap points across missing, unclear, and conflicting areas without exceeding totalAreaGap
  const missingDeduction = missingAreas.length ? Math.round(missingAreas.length * areaShare) : 0;
  const unclearDeduction = unclearAreas.length ? Math.round(unclearAreas.length * areaShare) : 0;
  const conflictAreaDeduction = conflictAreas.length ? Math.max(0, totalAreaGap - missingDeduction - unclearDeduction) : 0;

  // Extra penalty only for unconfirmed assumptions sitting inside otherwise-defined areas (avoids double-counting).
  const extraOpenInferred = inferredReqs.filter((r) => areaMap[r.area] === "defined");
  const inferredPenalty = extraOpenInferred.length > 0 ? Math.min(15, extraOpenInferred.length * 4) : 0;

  // Blocking conflict penalty (separate from missing/unclear areas)
  const conflictPenalty = activeConflicts > 0 ? Math.min(35, 15 + (activeConflicts - 1) * 10) : 0;
  const uncappedScore = Math.max(0, rawScore - conflictPenalty - inferredPenalty);

  // Hard cap: a project with active blocking conflicts must NEVER appear fully ready
  const blocked = activeConflicts > 0;
  const capLimit = blocked ? 79 : null;
  let score = uncappedScore;
  let capped = false;
  if (blocked && score > capLimit) {
    score = capLimit;
    capped = true;
  }

  const pickTargetForArea = (areaKey) => {
    const bucket = areaBuckets.get(areaKey);
    const list = bucket?.reqs || [];
    const prioritized =
      list.find((r) => r.status === "conflicting") ||
      list.find((r) => r.status === "missing") ||
      list.find((r) => r.status === "unclear") ||
      list.find((r) => r.status === "inferred") ||
      list[0] ||
      null;
    const q = prioritized ? questionByReq.get(prioritized.id) : null;
    return { req: prioritized, question: q || null };
  };

  const statusRank = { conflicting: 0, missing: 1, unclear: 2, defined: 3 };
  const area_details = areaKeys
    .map((key) => {
      const bucket = areaBuckets.get(key);
      const { req, question } = pickTargetForArea(key);
      const st = areaMap[key];
      const hasInferredInDefined = st === "defined" && bucket.reqs.some((r) => r.status === "inferred");
      return {
        area: key,
        status: st,
        count: bucket.reqs.length || (bucket.deliverables?.length || 0),
        req_id: req?.id || "",
        req_title: req?.title || "",
        question_id: question?.id || "",
        question_status: question?.status || "",
        weight: Math.round(areaShare),
        credit: st === "defined" ? Math.round(areaShare) : 0,
        deduction: st === "defined" ? 0 : -Math.round(areaShare),
        note:
          st === "conflicting"
            ? "Blocked by active conflict"
            : st === "missing"
              ? question?.status === "manually_closed"
                ? "Missing (question manually closed — still needs evidence)"
                : "Missing required detail"
              : st === "unclear"
                ? "Needs clarification or confirmation"
                : hasInferredInDefined
                  ? "Defined, with unconfirmed assumption(s)"
                  : "Defined",
      };
    })
    .sort((x, y) => (statusRank[x.status] ?? 4) - (statusRank[y.status] ?? 4));

  const blockers = [];
  for (const r of conflictReqs) {
    const q = questionByReq.get(r.id);
    blockers.push({
      id: r.id,
      kind: "conflict",
      title: r.title,
      area: r.area || "scope",
      req_id: r.id,
      question_id: q?.id || "",
      reason: r.incompatibility || r.reason || "Contradictory requirements need resolution.",
      action_tab: "review",
      action_filter: "conflicting",
    });
  }
  for (const c of pendingConflictChanges) {
    blockers.push({
      id: c.id,
      kind: "conflict_proposal",
      title: c.title,
      area: c.area || "scope",
      req_id: c.related || "",
      question_id: c.question_id || "",
      reason: c.reason || "New evidence conflicts with an approved decision.",
      action_tab: "clarify",
      action_filter: "",
    });
  }

  const deductions = [];
  if (activeConflicts > 0) {
    const firstBlocker = blockers[0];
    deductions.push({
      label: `Active conflicts (${activeConflicts})`,
      points: -conflictPenalty,
      count: activeConflicts,
      action_tab: firstBlocker?.action_tab || (conflictReqs.length ? "review" : "clarify"),
      action_filter: firstBlocker?.action_filter || (conflictReqs.length ? "conflicting" : ""),
      req_id: firstBlocker?.req_id || "",
      question_id: firstBlocker?.question_id || "",
      reason: "Resolve blocking contradictions before finalizing the brief.",
    });
  }
  if (missingAreas.length > 0) {
    const first = pickTargetForArea(missingAreas[0]);
    deductions.push({
      label: `Missing areas (${missingAreas.length})`,
      points: -missingDeduction,
      count: missingAreas.length,
      action_tab: first.question && first.question.status !== "manually_closed" ? "clarify" : "review",
      action_filter: "missing",
      req_id: first.req?.id || "",
      question_id: first.question?.id || "",
      reason: missingAreas.join(", "),
    });
  }
  if (unclearAreas.length > 0) {
    const first = pickTargetForArea(unclearAreas[0]);
    deductions.push({
      label: `Open / unclear areas (${unclearAreas.length})`,
      points: -unclearDeduction,
      count: unclearAreas.length,
      action_tab: first.question && first.question.status !== "manually_closed" ? "clarify" : "review",
      action_filter: "unclear",
      req_id: first.req?.id || "",
      question_id: first.question?.id || "",
      reason: unclearAreas.join(", "),
    });
  }
  if (conflictAreas.length > 0 && conflictAreaDeduction > 0) {
    const first = pickTargetForArea(conflictAreas[0]);
    deductions.push({
      label: `Undefined conflicted areas (${conflictAreas.length})`,
      points: -conflictAreaDeduction,
      count: conflictAreas.length,
      action_tab: "review",
      action_filter: "conflicting",
      req_id: first.req?.id || "",
      question_id: first.question?.id || "",
      reason: `${conflictAreas.join(", ")} (not yet defined)`,
    });
  }
  if (extraOpenInferred.length > 0) {
    deductions.push({
      label: `Unconfirmed assumptions (${extraOpenInferred.length})`,
      points: -inferredPenalty,
      count: extraOpenInferred.length,
      action_tab: "review",
      action_filter: "inferred",
      req_id: extraOpenInferred[0]?.id || "",
      question_id: questionByReq.get(extraOpenInferred[0]?.id)?.id || "",
      reason: "Confirm, keep as possibility, or reject inferred items.",
    });
  }
  if (pendingProposalChanges.length > 0) {
    deductions.push({
      label: `Pending review (${pendingProposalChanges.length})`,
      points: 0,
      count: pendingProposalChanges.length,
      action_tab: "clarify",
      action_filter: "",
      req_id: pendingProposalChanges[0]?.related || "",
      question_id: pendingProposalChanges[0]?.question_id || "",
      reason: "Awaiting approval — pending answers do not increase readiness until accepted.",
    });
  }

  let next_action = null;
  if (blockers.length > 0) {
    const b = blockers[0];
    next_action = {
      label: `Resolve conflict: ${b.title}`,
      reason: b.reason,
      tab: b.action_tab,
      filter: b.action_filter,
      req_id: b.req_id,
      question_id: b.question_id,
    };
  } else if (pendingProposalChanges.length > 0) {
    const c = pendingProposalChanges[0];
    next_action = {
      label: `Review pending proposal: ${c.title}`,
      reason: "Accept or reject to update committed facts and readiness.",
      tab: "clarify",
      filter: "",
      req_id: c.related || "",
      question_id: c.question_id || "",
    };
  } else if (missingAreas.length > 0) {
    const first = pickTargetForArea(missingAreas[0]);
    next_action = {
      label: `Clarify missing ${missingAreas[0]}`,
      reason: first.question?.text || first.req?.question || `Add the missing ${missingAreas[0]} detail.`,
      tab: first.question ? "clarify" : "review",
      filter: "missing",
      req_id: first.req?.id || "",
      question_id: first.question?.id || "",
    };
  } else if (unclearAreas.length > 0) {
    const first = pickTargetForArea(unclearAreas[0]);
    next_action = {
      label: `Clarify ${unclearAreas[0]}`,
      reason: first.question?.text || first.req?.question || `Confirm the open ${unclearAreas[0]} detail.`,
      tab: first.question ? "clarify" : "review",
      filter: "unclear",
      req_id: first.req?.id || "",
      question_id: first.question?.id || "",
    };
  } else if (extraOpenInferred.length > 0) {
    next_action = {
      label: `Review assumption: ${extraOpenInferred[0].title}`,
      reason: "Confirm, keep as possibility, or reject to finalize scope.",
      tab: "review",
      filter: "inferred",
      req_id: extraOpenInferred[0].id,
      question_id: questionByReq.get(extraOpenInferred[0].id)?.id || "",
    };
  } else {
    next_action = {
      label: "Check and export brief",
      reason: "All relevant project areas are defined.",
      tab: "brief",
      filter: "",
      req_id: "",
      question_id: "",
    };
  }

  const cap_reason = blocked
    ? capped
      ? `Capped at ${capLimit}% (down from ${uncappedScore}%) because ${activeConflicts} active conflict${activeConflicts === 1 ? "" : "s"} must be resolved before finalizing.`
      : `Blocked while ${activeConflicts} active conflict${activeConflicts === 1 ? "" : "s"} remain unresolved (maximum allowed: ${capLimit}%).`
    : "";

  const manuallyClosedOpenCount = questions.filter(
    (q) =>
      q.status === "manually_closed" &&
      q.related &&
      reqs.some((r) => r.id === q.related && ["missing", "unclear", "inferred", "conflicting"].includes(r.status)),
  ).length;

  return {
    score,
    raw_score: rawScore,
    uncapped_score: uncappedScore,
    blocked,
    capped,
    cap_limit: capLimit,
    cap_reason,
    active_conflicts: activeConflicts,
    pending_proposals: pendingProposalChanges.length,
    manually_closed_open: manuallyClosedOpenCount,
    relevant_areas: areaKeys.length,
    defined_areas: definedCount,
    open_decisions: missingReqs.length + unclearReqs.length + inferredReqs.length + activeConflicts,
    area_map: areaMap,
    area_details,
    blockers,
    deductions,
    next_action,
    summary: blocked
      ? `Blocked by ${activeConflicts} active conflict${activeConflicts === 1 ? "" : "s"}. Readiness is capped at ${capLimit}%.`
      : `${definedCount} of ${areaKeys.length} relevant areas defined.${pendingProposalChanges.length ? ` ${pendingProposalChanges.length} proposal${pendingProposalChanges.length === 1 ? "" : "s"} pending review.` : ""}`,
  };
}

