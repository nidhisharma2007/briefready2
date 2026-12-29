const DECISIONS = {
  objectives: "the project objective",
  audience: "the intended audience",
  scope: "the scope of work",
  features: "the feature set",
  functional: "functional requirements",
  technical: "technical requirements",
  quality: "quality expectations",
  dependencies: "dependencies",
  constraints: "project constraints",
  budget: "the budget",
  timeline: "the delivery schedule",
  deliverables: "the handover requirements",
  acceptance: "the acceptance criteria",
  responsibilities: "project responsibilities",
  background: "the project context",
};

const HINDI_DECISIONS = {
  objectives: "परियोजना का उद्देश्य",
  audience: "लक्षित उपयोगकर्ता",
  scope: "कार्यक्षेत्र",
  features: "सुविधाएँ",
  functional: "कार्यात्मक आवश्यकताएँ",
  technical: "तकनीकी आवश्यकताएँ",
  quality: "गुणवत्ता मानक",
  dependencies: "निर्भरताएँ",
  constraints: "सीमाएँ",
  budget: "बजट",
  timeline: "समयसीमा",
  deliverables: "हैंडओवर सामग्री",
  acceptance: "स्वीकृति मानदंड",
  responsibilities: "ज़िम्मेदारियाँ",
  background: "पृष्ठभूमि",
};

export function series(items) {
  const unique = [...new Set(items)];
  if (unique.length < 3) return unique.join(" and ");
  return `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`;
}

function hindiSeries(items) {
  const unique = [...new Set(items)];
  if (unique.length < 3) return unique.join(" और ");
  return `${unique.slice(0, -1).join(", ")} और ${unique[unique.length - 1]}`;
}

const AN_EXCEPTIONS = /^(?:hour|honest|honor|honour|heir|herb|api|sms|otp|html|http|https|sql|ssl|ssh|xml|erp|seo|svg|ngo|nda|faq|mvp|roi|sla|llm|lms|hr|mfa|rss|nfc|nlp|sdk|f&b|r&d|xss)\b/i;
const A_EXCEPTIONS = /^(?:user|use[drs]?|using|usual|utility|utilities|unified|uniform|unique|unit|university|universal|one(?:\b|-)|once|euro|european|url|uuid|ui|ux|upi|utensil|ufo|crm|pdf|kpi|qr(?:-?code)?)\b/i;

export function fixArticles(text) {
  return String(text || "").replace(/\b(a|an)\s+([A-Za-z][A-Za-z0-9'/-]*)/g, (full, art, word) => {
    const lowerWord = word.toLowerCase();
    const isUpper = art[0] === "A";
    let shouldBeAn;
    if (AN_EXCEPTIONS.test(lowerWord)) {
      shouldBeAn = true;
    } else if (A_EXCEPTIONS.test(lowerWord)) {
      shouldBeAn = false;
    } else if (/^[FHLMNRSX][BCDFGHJKLMNPQRSTVWXYZ]{1,4}$/.test(word)) {
      shouldBeAn = true;
    } else {
      shouldBeAn = /^[aeiou]/i.test(lowerWord);
    }
    const fixed = shouldBeAn ? (isUpper ? "An" : "an") : (isUpper ? "A" : "a");
    return `${fixed} ${word}`;
  });
}

function cleanPhraseTokens(raw) {
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "our", "your", "are", "was", "will", "should", "must", "can", "into", "is", "of", "to", "in", "on", "at", "by", "a", "an", "as", "be", "design", "target", "intended", "project", "client", "client’s", "scope", "include", "build", "create", "develop", "provide", "work", "within"]);
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
}

const PRESERVED_TERMS = {
  ui: "UI",
  ux: "UX",
  api: "API",
  apis: "APIs",
  seo: "SEO",
  qr: "QR",
  otp: "OTP",
  sms: "SMS",
  crm: "CRM",
  erp: "ERP",
  pdf: "PDF",
  ai: "AI",
  ml: "ML",
  llm: "LLM",
  ios: "iOS",
  android: "Android",
  whatsapp: "WhatsApp",
  wordpress: "WordPress",
  shopify: "Shopify",
  stripe: "Stripe",
  razorpay: "Razorpay",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
  aws: "AWS",
  gcp: "GCP",
  ssl: "SSL",
  sso: "SSO",
  https: "HTTPS",
  kpi: "KPI",
  kpis: "KPIs",
  gst: "GST",
  upi: "UPI",
};

export function formatDeliverablePhrase(raw) {
  const cleaned = String(raw || "").replace(/\s+/g, " ").trim().replace(/[.!?।]+$/g, "");
  if (!cleaned) return "";
  if (/[\u0900-\u097f]/.test(cleaned)) return cleaned;
  return cleaned
    .split(/(\s+|[-/&])/)
    .map((part) => {
      if (!part || /^(\s+|[-/&])$/.test(part)) return part;
      const lower = part.toLowerCase();
      if (PRESERVED_TERMS[lower]) return PRESERVED_TERMS[lower];
      if (/^[A-Z0-9]{2,5}$/.test(part)) return part;
      return lower;
    })
    .join("");
}

function hasScopeOrNumericSignatureMismatch(candidate, existingText) {
  const c = String(candidate || "").toLowerCase();
  const e = String(existingText || "").toLowerCase();
  const cPhases = [...new Set((c.match(/\b(?:phase|stage|sprint|part|milestone)\s*(?:\d+|one|two|three|four)\b/gi) || []).map((x) => x.toLowerCase().replace(/\s+/g, " ")))];
  if (cPhases.some((ph) => !e.includes(ph))) return true;
  const cNums = [...new Set((c.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []))];
  if (cNums.length) {
    const eNums = new Set(e.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []);
    if (cNums.some((n) => !eNums.has(n))) return true;
  }
  const cRoles = [...new Set((c.match(/\b(?:admins?|staff|customers?|users?|students?|teachers?|doctors?|patients?|guests?|vendors?|managers?|parents?|families|visitors?)\b/gi) || []).map((x) => x.toLowerCase().replace(/s$/, "")))];
  if (cRoles.some((rl) => !new RegExp(`\\b${rl}s?\\b`, "i").test(e))) return true;
  return false;
}

export function isPhraseAlreadyCovered(candidate, existingText) {
  const candNorm = String(candidate || "").toLowerCase().replace(/[.!?।]+$/g, "").replace(/\s+/g, " ").trim();
  const existNorm = String(existingText || "").toLowerCase().replace(/\s+/g, " ");
  if (!candNorm) return true;
  if (hasScopeOrNumericSignatureMismatch(candNorm, existNorm)) return false;
  if (existNorm.includes(candNorm)) return true;

  // Catch cases like "for Delhi families. Design for Delhi families."
  const strippedLead = candNorm.replace(/^(?:design|build|create|intended|target|made|tailored|suitable)\s+(?:specifically\s+)?(?:for|by)\s+/i, "").trim();
  if (strippedLead.length >= 5 && (existNorm.includes(`for ${strippedLead}`) || existNorm.includes(`targeting ${strippedLead}`))) {
    return true;
  }

  // Catch high token containment when candidate is short (audience/tech/handover/scope)
  const candTokens = cleanPhraseTokens(candNorm);
  if (candTokens.length >= 2 && candTokens.length <= 6) {
    const existSet = new Set(cleanPhraseTokens(existNorm));
    const matches = candTokens.filter((t) => existSet.has(t)).length;
    if (matches === candTokens.length) return true;
  }
  return false;
}

function isPredominantlyHindi(lines, requirements = []) {
  const scopeKeys = ["overview", "objectives", "audience", "scope", "features", "functional", "technical", "deliverables", "background", "constraints", "excluded", "quality", "responsibilities", "acceptance"];
  let sample = scopeKeys.flatMap((k) => lines?.[k] || []).join(" ");
  if (!/[\u0900-\u097f]/.test(sample) && Array.isArray(requirements) && requirements.length) {
    sample = requirements
      .filter((r) => r && r.status !== "missing" && r.origin !== "implementation_detail")
      .map((r) => r.description || "")
      .join(" ");
  }
  const devCount = (sample.match(/[\u0900-\u097f]/g) || []).length;
  const latCount = (sample.match(/[A-Za-z]/g) || []).length;
  return devCount >= 10 && devCount >= latCount;
}

export function directive(area, rawText) {
  let text = String(rawText || "").replace(/\s+/g, " ").trim().replace(/^[ .]+|[ .]+$/g, "");
  text = text.replace(
    /\b(?:my|our)\b(?!\s+(?:project )?(?:budget|objective|target|delivery|deadline|timeline|goal)\b)/gi,
    "the client’s",
  );
  if (area === "budget") {
    text = text.replace(/^\d+\s+(?=[A-Za-z\u0900-\u097f])/u, "").trim();
    text = text.replace(
      /^(?:go\s+with|pick|choose|use|keep|let'?s\s+(?:go\s+with|use|do))\s+(?:the\s+)?(?:smaller|lower|lesser|cheaper|larger|higher|bigger|first|second|earlier|later)\s+(?:amount|budget|option|one|figure|price)[,:]?\s*/i,
      "",
    ).trim();
    text = text.split(
      /\s+and\s+(?=(?:(?:i|we)\s+)?(?:want|need|expect|require)\s+(?:it|delivery|the project)\b|(?:the\s+)?(?:timeline|deadline)\b)/i,
    )[0];
    text = text.replace(
      /\s*(?:,\s*)?(?:instead of|rather than|down from|up from|not)\s+(?:the\s+(?:old|previous|earlier|initial|original)\s+)?(?:budget\s+(?:of\s+)?)?(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\b/gi,
      "",
    );
    text = text.replace(
      /\b(?:from)\s+(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\s+(?:to)\s+((?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?)/gi,
      "$1",
    );
    text = text.replace(
      /(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\s*(?:ki\s+jagah|के\s+बजाय)\s*/gi,
      "",
    );
    if (/^(?:phase|stage|sprint|part)\s*\d+\s+budget\b/i.test(text)) {
      return text.replace(/^\d+\s+/u, "");
    }
    text = text
      .replace(
        /^(?:(?:our|my|the|the client’s|the client's) )?(?:(?:revised|updated|new|final)\s+)?(?:project )?budget\s*(?:(?:is|of)\b|:)?\s*/i,
        "",
      )
      .trim();
    text = text.replace(/(?<![\d.,])\d{4,15}(?![\d,]|\.\d{3})/g, (m) =>
      Number(m).toLocaleString("en-US"),
    );
    if (
      /^(?:[$₹€£\d]|(?:inr|rs|usd|eur|gbp|up to|around|between|approximately|about|at most|no more than)\b)/i.test(
        text,
      )
    ) {
      return `Work within a budget of ${text}`;
    }
  }
  if (area === "timeline") {
    text = text.replace(
      /^(?:We need delivery|Delivery|Due|Deadline)\s*:?\s+(?=within|by|before|after|in |on )/i,
      "Deliver ",
    );
    text = text.replace(
      /^Our (?:target )?delivery timeframe is (?:in\s+)?(?=by\b|before\b|within\b|after\b|on\b|in\b)/i,
      "Target delivery ",
    );
    text = text.replace(
      /^Our (?:target )?delivery timeframe is (?:in )?/i,
      "Target delivery in ",
    );
    text = text.replace(/^Target delivery in (by|before|within|after|on)\b/i, "Deliver $1");
    text = text.replace(/^We aim to launch /i, "Aim to launch ");
    text = text.replace(
      /^The (?:website|application|app|project) must be delivered /i,
      "Deliver ",
    );
    text = text.replace(/^We need the (?:website|application|app|project) delivered /i, "Deliver ");
  }
  if (area === "technical") {
    text = text.replace(/^We require /i, "Use ");
  }
  if (area === "excluded") {
    const match = /^We have excluded (.*) from the scope$/i.exec(text);
    if (match) return `Exclude ${match[1]} from the scope`;
    const noReq = /^(?:no|without)\s+(.+?)\s+(?:is|are)\s+(?:required|needed)\b/i.exec(text);
    if (noReq) return `A ${noReq[1].trim()} is out of scope`;
    text = text.replace(/\s*\b(?:nahi|nhi)\s+chahiye\b/gi, "").trim();
    text = text.replace(/^(?:no|without) /i, "Do not include ");
  }
  if (area === "deliverables") {
    text = text.replace(/^We expect /i, "Provide ");
  }
  if (area === "audience") {
    text = text.replace(/^This project is intended for /i, "Design for ");
  }
  if (area === "scope" || area === "features" || area === "functional") {
    text = text.replace(
      /^(?:customers|users|staff) should be able to /i,
      (m) => `Enable ${m.split(/\s+/)[0].toLowerCase()} to `,
    );
    text = text.replace(/^(?:we|i) (?:also )?(?:want|need) (?!to )/i, "Include ");
  }
  if (area === "features") {
    text = text.replace(/^The scope includes /i, "Include ");
  }
  text = text.replace(/^(?:Our objective is to|We (?:want|need|would like) to) /i, "");
  text = text.replace(/^The scope should /i, "");
  const request = /^(?:(?:i|we) (?:need|want|would like|require)|please (?:make|build)) (.+)/i.exec(
    text,
  );
  if (request) {
    let subject = request[1];
    let verb = "Provide ";
    if (
      /^(?:a |an |the )?(?:[\w-]+ ){0,4}(?:website|application|app|web app|portal|platform|tool|dashboard|chatbot|online store)\b/i.test(
        subject,
      )
    ) {
      verb = "Develop ";
      subject = subject.replace(/\bapp\b/gi, "application");
    } else if (
      /^(?:a |an |the )?(?:[\w-]+ ){0,3}(?:logo|design|poster|brochure|campaign|report|video|survey)\b/i.test(
        subject,
      )
    ) {
      verb = "Create ";
    }
    text = verb + subject;
  }
  text = text.replace(/\s{2,}/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();
  return fixArticles(text);
}

export function compose(lines, requirements, facts, deliverables) {
  const confirmed = new Set(
    Object.values(facts)
      .filter((r) => r.status === "confirmed")
      .map((r) => r.area),
  );
  const hindiOutput = isPredominantlyHindi(lines, requirements);
  const sentences = [];
  const seen = new Set();

  function add(raw) {
    const text = fixArticles(String(raw || "").replace(/^[ .]+|[ .]+$/g, ""));
    if (!text) return;
    const normalized = text.toLowerCase().replace(/[.!?।]+$/g, "").trim();
    if (seen.has(normalized)) return;
    seen.add(normalized);
    const ending = "!?।".includes(text[text.length - 1]) ? "" : hindiOutput ? "।" : ".";
    sentences.push(text[0].toUpperCase() + text.slice(1) + ending);
  }

  const order = [
    "overview",
    "objectives",
    "background",
    "audience",
    "scope",
    "functional",
    "features",
    "quality",
    "technical",
    "dependencies",
    "constraints",
    "deliverables",
    "responsibilities",
    "acceptance",
    "excluded",
    "budget",
    "timeline",
  ];
  const simpleExclusions = [];
  for (const area of order) {
    if ((area === "budget" || area === "timeline") && !confirmed.has(area)) continue;
    for (const line of lines[area] || []) {
      const text = directive(area, line);
      const joinedSoFar = sentences.join(" ");
      if (area === "audience" && isPhraseAlreadyCovered(text, joinedSoFar)) {
        continue;
      }
      if (area === "objectives" && /^(?:this project is designed|the client’s project will focus on)\s+/i.test(text)) {
        const core = text.replace(/^(?:this project is designed|the client’s project will focus on)\s+/i, "");
        if (isPhraseAlreadyCovered(core, joinedSoFar)) continue;
      }
      if (
        area === "technical" &&
        text.startsWith("Use ") &&
        isPhraseAlreadyCovered(text.slice(4), joinedSoFar)
      ) {
        continue;
      }
      if (area === "overview" && text.startsWith("We are defining the scope")) continue;
      if (
        (area === "scope" || area === "features" || area === "functional" || area === "constraints" || area === "deliverables") &&
        isPhraseAlreadyCovered(text, joinedSoFar)
      ) {
        continue;
      }
      if (area === "excluded") {
        const exclMatch = /^(?:Exclude|Do not include)\s+(.+?)(?:\s+from the scope)?$/i.exec(text);
        const hasQualifier = /\b(?:phase|stage|sprint|part|milestone|for|when|unless|except)\b/i.test(text);
        if (exclMatch && !hasQualifier && !/[\u0900-\u097f]/.test(exclMatch[1]) && exclMatch[1].length <= 45) {
          const item = exclMatch[1].replace(/[.!?।]+$/g, "").trim();
          if (item && !simpleExclusions.some((x) => x.toLowerCase() === item.toLowerCase())) {
            simpleExclusions.push(item);
          }
          continue;
        }
      }
      if (
        area === "timeline" &&
        sentences.length &&
        sentences[sentences.length - 1].startsWith("Work within a budget") &&
        /^(?:Target delivery in |Deliver |Aim to launch |Launch )/i.test(text)
      ) {
        const last = sentences[sentences.length - 1].replace(/[.।]+$/, "");
        sentences[sentences.length - 1] = fixArticles(`${last} and ${text[0].toLowerCase()}${text.slice(1).replace(/[.।]+$/, "")}.`);
      } else {
        add(text);
      }
    }
    if (area === "excluded" && simpleExclusions.length) {
      add(`Exclude ${series(simpleExclusions)} from the scope`);
    }
  }

  // Group missing handover deliverables into ONE fluent sentence instead of robotic repetition
  const extraDeliverables = [];
  const currentHaystack = sentences.join(" ").toLowerCase();
  for (const output of deliverables || []) {
    const outTitle = String(output.title || "").trim();
    if (!outTitle) continue;
    const baseTitle = outTitle.toLowerCase().replace(/\s+(?:flow|system|integration|setup|functionality)$/i, "").trim();
    if (
      currentHaystack.includes(outTitle.toLowerCase()) ||
      (baseTitle.length >= 4 && currentHaystack.includes(baseTitle)) ||
      isPhraseAlreadyCovered(outTitle, currentHaystack)
    ) {
      continue;
    }
    extraDeliverables.push(fixArticles(formatDeliverablePhrase(outTitle)));
  }
  if (extraDeliverables.length) {
    if (hindiOutput) {
      add(`हैंडओवर में ${hindiSeries(extraDeliverables)} शामिल करें`);
    } else {
      add(`Deliverables to hand over include ${series(extraDeliverables)}`);
    }
  }

  const activeConflicts = (requirements || []).filter((r) => r.status === "conflicting");
  if (activeConflicts.length && !hindiOutput) {
    const conflictNames = [...new Set(activeConflicts.map((c) => c.title.replace(/^Different\s+/i, "").replace(/\s+targets$/i, "").toLowerCase()))];
    add(`Note: conflicting instructions remain unresolved for ${series(conflictNames)} — neither side is treated as agreed until confirmed`);
  }

  const pending = new Set(
    (requirements || [])
      .filter((r) => ["unclear", "missing", "inferred", "conflicting"].includes(r.status))
      .map((r) => r.area),
  );
  if (pending.has("scope") && pending.has("features")) pending.delete("features");
  if (!sentences.length) {
    pending.add("objectives");
    pending.add("scope");
  }
  if (pending.size) {
    const dict = hindiOutput ? HINDI_DECISIONS : DECISIONS;
    const topics = Object.entries(dict)
      .filter(([area]) => pending.has(area))
      .map(([, label]) => label);
    if (topics.length) {
      if (hindiOutput) {
        add(`काम शुरू करने से पहले क्लाइंट से ${hindiSeries(topics)} की पुष्टि करें`);
      } else {
        add(`Before implementation, confirm ${series(topics)} with the client`);
      }
    }
  }
  return fixArticles(sentences.join(" "))
    .replace(/([.!?।])([^\s.!?।])/g, "$1 $2")
    .replace(/\s{2,}/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([,.;:!?।])/g, "$1")
    .trim();
}
