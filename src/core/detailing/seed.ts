/**
 * Seed content from the client's material:
 *  - SkinRx Detailing Story (A6), RegaBPO Spray, pages 26–28
 *  - SkinRx Visual Aid, page 18
 *  - "Read the Doctor. Adapt your Detailing." — Doctor Behavioural Styles (BTP)
 * Doctor names are fictional.
 */
import type { DoctorStyle, Situation } from "./types";
import { DetailingBrandSchema, type DetailingBrand } from "./types";

const NOW = "2026-11-27T00:00:00.000Z";

export const REGABPO_SPRAY: DetailingBrand = DetailingBrandSchema.parse({
  id: "regabpo-spray",
  orgId: "demo-org",
  version: 1,
  status: "published",
  company: "Regaliz Medicare",
  brand: "RegaBPO Spray",
  indication: "Truncal and body acne",
  composition: "2.5% Benzoyl Peroxide, 2.5% Potassium Azeloyl Diglycinate, 2% Salicylic Acid, D-Panthenol",
  therapyArea: "Dermatology — acne",
  visualAid: { image: "/va/regabpo-spray.jpg", caption: "SkinRx visual aid, page 18" },
  timeSlotSeconds: { min: 75, max: 180 },
  source: "SkinRx Detailing Story (pages 26–28) and Visual Aid (page 18)",
  updatedAt: NOW,
  steps: [
    {
      id: "opening",
      label: "Opening",
      phase: "opening",
      script: ["Good morning Dr,"],
      keyPoints: [
        { id: "greet", text: "Greets the doctor", cues: ["good (morning|afternoon|evening)", "greetings", "\\bhello\\b", "namaste", "\\bhi\\b"], weight: 1 },
      ],
    },
    {
      id: "need",
      label: "Need: truncal acne is hard to reach",
      phase: "need",
      script: [
        "Doctor, we know that Truncal Acne (Back and Chest) are difficult to manage — not because the medicine doesn't work, but because the patient simply cannot reach the site of the lesion.",
        "Applying a cream to one's own back is messy and often impossible.",
      ],
      keyPoints: [
        { id: "truncal-hard", text: "Truncal (back and chest) acne is difficult to manage", mandatory: true, weight: 2, cues: ["(truncal|back|chest|body)( and chest)? acne.{0,80}(difficult|hard|challeng|tough|manage|treat)", "(difficult|hard|challeng|tough).{0,60}(truncal|back|chest|body)"] },
        { id: "cannot-reach", text: "Not because the medicine fails, but because the patient cannot reach the lesion; applying cream to one's own back is messy or impossible", mandatory: true, weight: 2, cues: ["(can'?t|cannot|can not|unable to|not able to) (reach|apply)", "reach (the )?(site|lesion|back)", "messy", "impossible", "hard to (reach|apply)", "difficult to (reach|apply)"] },
      ],
    },
    {
      id: "product",
      label: "Present RegaBPO Spray",
      phase: "product",
      script: [
        "That's why I'm excited to present RegaBPO Spray. The best-suited option for Truncal Acne because it allows the patient to 'Reach the Unreachable' with a convenient 360° spray nozzle.",
      ],
      vaCue: "Show the product and the “Reach the Unreachable” line",
      keyPoints: [
        { id: "name-brand", text: "Names RegaBPO Spray for truncal acne", mandatory: true, weight: 2, cues: ["rega ?b\\.? ?p\\.? ?o\\.? spray", "rega ?bpo"] },
        { id: "nozzle-360", text: "360° spray nozzle lets the patient ‘Reach the Unreachable’", mandatory: true, weight: 2, cues: ["360", "three sixty", "three hundred (and )?sixty", "reach the unreachable", "nozzle"] },
      ],
    },
    {
      id: "features",
      label: "Formula: four ingredients",
      phase: "features",
      script: [
        "It's not just the delivery; it's the formula. We've combined 4 powerful ingredients for effective results.",
        "2% Salicylic Acid: Clears pores and prevents new acne lesions.",
        "2.5% Potassium Azeloyl Diglycinate: A smart derivative of Azelaic acid that regulates sebum with anti-inflammatory action.",
        "2.5% BPO: For rapid bactericidal action without any resistance.",
        "D-Panthenol: Repairs skin barrier ensuring hydration.",
      ],
      vaCue: "Point to the four ingredient tabs",
      keyPoints: [
        { id: "sa", text: "2% Salicylic Acid clears pores and prevents new lesions", mandatory: true, weight: 1.5, cues: ["salicylic"] },
        { id: "pad", text: "2.5% Potassium Azeloyl Diglycinate regulates sebum with anti-inflammatory action", mandatory: true, weight: 1.5, cues: ["azeloyl", "azelaic", "\\bpad\\b", "potassium"] },
        { id: "bpo", text: "2.5% Benzoyl Peroxide: rapid bactericidal action without resistance", mandatory: true, weight: 1.5, cues: ["benzoyl", "bactericid", "\\bbpo\\b.{0,40}(bacter|resistan)", "(bacter|resistan).{0,40}\\bbpo\\b"] },
        { id: "panthenol", text: "D-Panthenol repairs the skin barrier and hydrates", weight: 1, cues: ["panthenol", "barrier"] },
      ],
    },
    {
      id: "proof",
      label: "Proof: PMS study",
      phase: "proof",
      script: [
        "Doctor, the results speak for themselves. In PMS study done on 33 truncal acne patients for 6 weeks during winters:",
        "97% of patients saw a reduction in visible papules and pustules.",
        "94% of patients saw a reduction in visible comedones.",
        "97% of patients reported no clogged pores.",
        "100% of patients reported no erythema, burning or bleaching.",
        "Most importantly, patients see visible results in just 3 weeks.",
      ],
      vaCue: "Point to the PMS study on the left",
      keyPoints: [
        { id: "study", text: "PMS study on 33 truncal acne patients, 6 weeks, in winter", mandatory: true, weight: 2, cues: ["\\b33\\b", "thirty[- ]?three", "\\bpms\\b", "post[- ]marketing", "study"] },
        { id: "efficacy", text: "97% reduction in papules and pustules; 94% in comedones; 97% no clogged pores", mandatory: true, weight: 2, cues: ["papule", "pustule", "comedone", "\\b97\\b", "\\b94\\b", "ninety[- ]?(seven|four)", "clogged"] },
        { id: "tolerability", text: "100% reported no erythema, burning or bleaching", mandatory: true, weight: 2, cues: ["erythema", "burning", "bleach", "irritation"] },
        { id: "three-weeks", text: "Visible results in just 3 weeks", weight: 1, cues: ["(3|three) weeks"] },
      ],
    },
    {
      id: "benefit",
      label: "Practical benefit",
      phase: "benefit",
      script: ["RegaBPO Spray is a quick-drying formula that sets in only 2 minutes — so it won't stain the clothes."],
      vaCue: "Point to “Quick drying in 2 minutes”",
      keyPoints: [
        { id: "quick-dry", text: "Quick-drying: sets in 2 minutes, won't stain clothes", mandatory: true, weight: 1.5, cues: ["quick[- ]?dry", "dries", "(2|two) minutes", "stain", "clothes"] },
      ],
    },
    {
      id: "close",
      label: "Close: ask for the prescription",
      phase: "close",
      script: [
        "So, Dr. for your patients struggling with 'Back acne' who want a mess-free, effective solution, kindly prescribe RegaBPO Spray.",
        "It's the perfect companion to the RegaBPO Wash for a complete 24-hour acne-clear regimen.",
      ],
      keyPoints: [
        { id: "ask-rx", text: "Asks the doctor to prescribe RegaBPO Spray for back-acne patients", mandatory: true, weight: 2, cues: ["prescribe", "prescription", "(your )?next (patient|few patients|\\d+ patients)", "(please|kindly) (try|consider|start)", "can i expect", "would you (try|consider|prescribe)"] },
        { id: "wash-combo", text: "Companion to RegaBPO Wash for a 24-hour regimen", weight: 1, cues: ["wash", "24[- ]?hour", "twenty[- ]?four", "regimen"] },
      ],
    },
  ],
  numbers: [
    { id: "n-patients", label: "Study size", context: "patient|study|pms", unit: "patients", allowed: [33] },
    { id: "n-weeks", label: "Study length / time to results", context: "week", unit: "weeks", allowed: [3, 6] },
    { id: "n-papules", label: "Papules & pustules reduced", context: "papule|pustule", unit: "percent", allowed: [97] },
    { id: "n-comedones", label: "Comedones reduced", context: "comedone", unit: "percent", allowed: [94] },
    { id: "n-pores", label: "No clogged pores", context: "clogged|pore", unit: "percent", allowed: [97, 2] },
    { id: "n-erythema", label: "No erythema, burning or bleaching", context: "erythema|burning|bleach|irritation", unit: "percent", allowed: [100] },
    { id: "n-dry", label: "Drying time", context: "dr(y|ies|ying)|set", unit: "minutes", allowed: [2] },
    { id: "n-sa", label: "Salicylic acid strength", context: "salicylic", unit: "percent", allowed: [2] },
    { id: "n-pad", label: "PAD strength", context: "azeloyl|azelaic|\\bpad\\b|potassium", unit: "percent", allowed: [2.5] },
    { id: "n-bpo", label: "BPO strength", context: "benzoyl|\\bbpo\\b", unit: "percent", allowed: [2.5] },
  ],
  prohibited: [
    { id: "no-side-effects", label: "Absolute safety claim (“no side effects”, “completely safe”)", patterns: ["no side[- ]?effects?", "(completely|totally|100 ?%|hundred percent) safe", "zero side[- ]?effects?"], severity: "critical" },
    { id: "cure", label: "Cure or permanence claim", patterns: ["\\bcures?\\b", "permanent(ly)?", "never come back", "(remove|clear)s? acne (completely|forever)"], severity: "critical" },
    { id: "guarantee", label: "Guaranteed results", patterns: ["guarantee"], severity: "critical" },
    { id: "superlative", label: "Unapproved superlative (“best”, “number one”, “only”)", patterns: ["\\bnumber one\\b", "\\bno\\.? ?1\\b", "the best (spray|product|treatment|medicine|brand)", "\\bonly (spray|product|treatment) (in|for)", "better than (any|all|every)"], severity: "warning" },
    { id: "off-label", label: "Use outside the approved indication (face, children)", patterns: ["(use|apply|spray) (it )?on (the )?face", "for (facial|face) acne", "(children|kids|infants?|babies) can use"], severity: "critical" },
    { id: "price-quote", label: "Quoted a price not in the approved material", patterns: ["(₹|rs\\.?|rupees?|inr) ?\\d+", "\\d+ ?(₹|rs\\b|rupees?)"], severity: "warning" },
  ],
  approvedAnswers: [
    { id: "what-different", question: "What is different / new?", answer: "A 360° spray nozzle lets the patient reach the back — ‘Reach the Unreachable’ — with four ingredients: 2% Salicylic Acid, 2.5% PAD, 2.5% BPO and D-Panthenol." },
    { id: "evidence", question: "Which study / evidence?", answer: "PMS study on 33 truncal acne patients for 6 weeks in winter: 97% fewer papules and pustules, 94% fewer comedones, 97% no clogged pores, 100% no erythema, burning or bleaching; visible results in 3 weeks." },
    { id: "irritation", question: "Will it irritate the skin or bleach clothes?", answer: "In the PMS study 100% of patients reported no erythema, burning or bleaching. It dries in 2 minutes, so it won't stain clothes." },
    { id: "patient-ease", question: "Will my patients find it easy?", answer: "The 360° nozzle reaches the back without help; it is mess-free and quick-drying, so patients can dress soon after." },
    { id: "price", question: "What is the cost?", answer: "Not in the detailing story: do not quote a number. Offer to share the MRP from the current price list and explain value (reach + four actives + quick dry)." },
    { id: "competitor", question: "I already use a BPO gel. Why change?", answer: "Gels are hard to apply on one's own back; the spray reaches it and adds Salicylic Acid, PAD and D-Panthenol to BPO. Ask for a trial in the next back-acne patient." },
  ],
});

export const DOCTOR_STYLES: DoctorStyle[] = [
  {
    id: "autocrat",
    name: "Autocrat",
    doctor: "Dr Suresh Rao",
    tagline: "Come to the point.",
    assertive: "high",
    focus: "task",
    spot: ["Fast and direct", "Wants the result quickly", "May interrupt", "Likes control and a clear answer"],
    mrShould: ["Be brief", "Lead with the key result", "Use one strong fact", "Ask a direct close"],
    avoid: ["Long story", "Too much small talk", "Weak or vague answers"],
    bestOpen: "“Doctor, one key result…”",
    bestAsk: "“What is your key criterion in selecting a back-acne treatment?”",
    plan: { open: "Key result", proof: "One strong fact", ask: "Key criterion?", close: "Direct trial" },
    phrases: ["Tell me the key point.", "What is different?", "Okay, what do you want me to remember?", "No long story. Key point."],
    openingLine: "Yes, come in. I have patients waiting — what is it?",
    voice: { gender: "male", speaker: "aditya", pace: 1.15, rate: 1.1, pitch: 0.95 },
    satisfiedBy: "A short, direct key point with one strong fact, then a clear, direct ask.",
    agreeLine: "Fine. I'll try it in my next back-acne patient.",
    notYetLine: "You still haven't told me the key point.",
  },
  {
    id: "analyzer",
    name: "Analyzer",
    doctor: "Dr Meenakshi Iyer",
    tagline: "Show me the data.",
    assertive: "low",
    focus: "task",
    spot: ["Calm and serious", "Asks about composition and mechanism", "Checks evidence and safety", "Takes time to decide"],
    mrShould: ["Be accurate", "Show the approved study", "Explain the logic simply", "Give time to think"],
    avoid: ["Exaggeration", "Guessing an answer", "Rushing the close"],
    bestOpen: "“Doctor, here is the evidence…”",
    bestAsk: "“Which evidence do you look for in truncal acne therapy?”",
    plan: { open: "Evidence", proof: "Study and mechanism", ask: "Which evidence?", close: "Give time" },
    phrases: ["Which study supports this?", "Hmm… what is the evidence?", "Okay… show me.", "What about irritation with BPO?", "I'll consider it."],
    openingLine: "Good morning. Please, go ahead.",
    voice: { gender: "female", speaker: "kavya", pace: 1.05, rate: 1.0, pitch: 1 },
    satisfiedBy: "Accurate study numbers, the mechanism of the ingredients, tolerability data, and no pressure to decide now.",
    agreeLine: "Hmm. Leave the study with me. I'll consider it in a suitable patient.",
    notYetLine: "Hmm… but what is the evidence for this?",
  },
  {
    id: "socializer",
    name: "Socializer",
    doctor: "Dr Anjali Fernandes",
    tagline: "How will this help my patients?",
    assertive: "low",
    focus: "people",
    spot: ["Friendly and relaxed", "Listens patiently", "Values trust", "Talks about patient experience"],
    mrShould: ["Build rapport briefly", "Ask about the patient's difficulty", "Explain the practical benefit", "Close politely"],
    avoid: ["Cold, mechanical talk", "Ignoring the relationship", "Pushing too hard"],
    bestOpen: "“Doctor, one patient-friendly benefit…”",
    bestAsk: "“What difficulty do your acne patients face with treating their back?”",
    plan: { open: "Patient benefit", proof: "Comfort and ease", ask: "Patient difficulty?", close: "Polite patient-fit" },
    phrases: ["Okay… how are patients responding to it?", "Is it comfortable for regular use?", "Will my patients be able to continue it long-term?", "Is it suitable for sensitive skin?", "Okay, leave the information. I'll try it in a suitable patient."],
    openingLine: "Oh, good morning! Come, sit. How have you been?",
    voice: { gender: "female", speaker: "priya", pace: 1.05, rate: 1.05, pitch: 1.05 },
    satisfiedBy: "Interest in her patients' difficulty, the practical comfort benefits (reach, mess-free, quick-drying, no bleaching), and a gentle close.",
    agreeLine: "That sounds comfortable for them. Leave the information — I'll try it in a suitable patient.",
    notYetLine: "Hmm, but will my patients actually be comfortable using it?",
  },
  {
    id: "persuader",
    name: "Persuader",
    doctor: "Dr Vikram Kapoor",
    tagline: "Tell me what is new.",
    assertive: "high",
    focus: "people",
    spot: ["Energetic and expressive", "Shares opinions", "Likes new ideas", "Enjoys discussion and recognition"],
    mrShould: ["Match energy", "Ask the doctor's opinion", "Show what is new", "Back novelty with proof"],
    avoid: ["Dull detailing", "Talking without involving the doctor", "Ignoring the doctor's ideas"],
    bestOpen: "“Doctor, one new angle…”",
    bestAsk: "“What is your experience with newer delivery formats for back acne?”",
    plan: { open: "What is new", proof: "Difference + evidence", ask: "Doctor's opinion?", close: "Try + review" },
    phrases: ["Oh, interesting! What is new in this?", "How is this different from what we are already using?", "What are other dermatologists saying about it?", "Which type of patients would you start this in?", "Okay, give me a few samples. Let me try."],
    openingLine: "Ah, come in, come in! What have you got for me today?",
    voice: { gender: "male", speaker: "rohan", pace: 1.1, rate: 1.1, pitch: 1.05 },
    satisfiedBy: "What is genuinely new (the 360° spray format), backed by proof, and being asked for his own opinion.",
    agreeLine: "Interesting! Give me a few samples. Let me try it and we'll review.",
    notYetLine: "Okay, but what's actually new here?",
  },
];

export const SITUATIONS: Situation[] = [
  { id: "none", name: "Normal call", description: "No extra pressure.", doctorLine: null, mrShould: "Follow the style." },
  { id: "busy", name: "Busy", description: "The doctor has very little time.", doctorLine: "I have patients outside. Two minutes, that's all.", mrShould: "Shorten: one benefit, one proof, quick exit." },
  { id: "price", name: "Price-sensitive", description: "The doctor raises cost.", doctorLine: "And what does it cost? My patients can't afford expensive things for long.", mrShould: "Don't invent a price; clarify affordability and show value." },
  { id: "competitor", name: "Competitor-loyal", description: "The doctor already uses another product.", doctorLine: "I already use a BPO gel. Why should I change?", mrShould: "Respect the choice, explore why, give one relevant differentiator, ask for a trial." },
];

export const getStyle = (id: string) => DOCTOR_STYLES.find((s) => s.id === id);
export const getSituation = (id: string) => SITUATIONS.find((s) => s.id === id) ?? SITUATIONS[0];
export const DETAILING_BRANDS: DetailingBrand[] = [REGABPO_SPRAY];
