/**
 * The icons a category can have, in the order the picker shows them, each with
 * the words that call for it. `null` is only ever chosen by hand.
 */
const ICONS = {
  essentials: ["Essentials", /\b(needs?|essentials?|necessit|must.?haves?|basics|fixed)/],
  home: ["Home", /\b(hous(e|ing)|homes?\b|rent(al)?\b|mortgage|condo|apartment|property|accommodation)/],
  utilities: ["Utilities", /\b(utilit|hydro|electric|power|energy)/],
  water: ["Water", /\bwater\b/],
  heating: ["Heating", /\b(heat|natural gas)/],
  repairs: ["Repairs", /\b(repair|maint[ea]n|renovat|tools?\b|diy|upkeep)/],
  furniture: ["Furniture", /\b(furni|decor|household|appliance)/],
  groceries: ["Groceries", /\b(grocer|supermarket)/],
  dining: ["Food", /\b(food|dining|restaurant|eat|takeout|take.out|meals?\b|lunch|dinner)/],
  coffee: ["Coffee", /\b(coffee|caf[eé])/],
  drinks: ["Drinks", /\b(alcohol|drinks?\b|bars?\b|wine|beer|nightlife|going out)/],
  car: ["Car", /\b(cars?\b|auto\b|vehicle|parking|driving|lease)/],
  fuel: ["Fuel", /\b(gas\b|fuel|petrol)/],
  transit: ["Transit", /\b(transport|transit|bus\b|subway|commut|train|uber|taxi)/],
  bike: ["Bike", /\b(bikes?\b|bicycle|cycling)/],
  travel: ["Travel", /\b(travel|trips?\b|vacation|holidays?\b|flights?\b)/],
  phone: ["Phone", /\b(phone|mobile|cell)/],
  internet: ["Internet", /\b(internet|wi.?fi|telecom)/],
  tech: ["Tech", /\b(tech|computer|laptop|software|electronics|gadget|ai\b)/],
  subscriptions: ["Subscriptions", /\b(subscri|membership|recurring)/],
  bills: ["Bills", /\b(bills?\b|tax(es)?\b|fees?\b|expenses?\b)/],
  health: ["Health", /\b(health|medical|doctor|dent(al|ist)|eyes?\b|physio|wellness|therapy)/],
  medicine: ["Medicine", /\b(medicine|medication|pharmacy|prescription|vitamin|supplement)/],
  fitness: ["Fitness", /\b(fitness|gym|sports?\b|workout|exercise)/],
  care: ["Personal care", /\b(personal care|self.?care|beauty|hair|skin|grooming|cosmetic)/],
  kids: ["Kids", /\b(kids?\b|child|baby|daycare|day care|son\b|daughter)/],
  pets: ["Pets", /\b(pets?\b|dogs?\b|cats?\b|vet\b)/],
  family: ["Family", /\b(family|parents|partner|friends|social)/],
  education: ["Education", /\b(educat|school|tuition|student|osap|courses?\b|university|college|learning)/],
  books: ["Books", /\b(books?\b|reading)/],
  wants: ["Wants", /\b(wants?\b|fun\b|lifestyle|treats?\b|extras?\b|discretionary)/],
  shopping: ["Shopping", /\b(shopping|stuff|amazon)/],
  clothes: ["Clothes", /\b(cloth|fashion|shoes|wardrobe)/],
  entertainment: ["Entertainment", /\b(entertain|movies?\b|film|tv\b|streaming|shows?\b)/],
  games: ["Games", /\b(gam(es?|ing)\b)/],
  music: ["Music", /\b(music|concert|instrument)/],
  hobbies: ["Hobbies", /\b(hobb|crafts?\b|art\b|creative)/],
  gifts: ["Gifts", /\b(gifts?\b|presents?\b|birthday|christmas)/],
  giving: ["Giving", /\b(giving|donat|charit|tithe|zakat)/],
  savings: ["Savings", /\b(sav(e|ings?)\b|tfsa|fhsa)/],
  emergency: ["Emergency fund", /\b(emergenc|rainy day|buffer|safety net)/],
  investing: ["Investing", /\b(invest|stocks?\b|etfs?\b|crypto|brokerage|wealth)/],
  retirement: ["Retirement", /\b(retire|rrsp|pension|401k|ira\b)/],
  goals: ["Goals", /\b(goals?\b|future|down.?payment|dreams?\b)/],
  debt: ["Debt", /\b(debts?\b|loans?\b|credit|loc\b|owed|interest)/],
  insurance: ["Insurance", /\binsurance/],
  work: ["Work", /\b(work|business|office|side (projects?|hustle)|freelanc)/],
  misc: ["Other", /\b(misc|other|random|everything else)/],
  star: ["Star", null],
  heart: ["Heart", null],
  plants: ["Plants", /\b(garden|plants?\b|flowers?\b)/],
  sun: ["Sun", null],
} as const satisfies Record<string, readonly [label: string, words: RegExp | null]>;

export type CategoryIconId = keyof typeof ICONS;

export const CATEGORY_ICON_IDS = Object.keys(ICONS) as CategoryIconId[];

export function getCategoryIconLabel(id: CategoryIconId): string {
  return ICONS[id][0];
}

export function isCategoryIconId(value: unknown): value is CategoryIconId {
  return typeof value === "string" && Object.hasOwn(ICONS, value);
}

/** The icon a name calls for. The first word that means something decides. */
export function guessCategoryIcon(name: string): CategoryIconId {
  const text = name.toLowerCase();
  let best: CategoryIconId = "misc";
  let bestAt = Infinity;
  let bestLength = 0;
  for (const id of CATEGORY_ICON_IDS) {
    const match = ICONS[id][1]?.exec(text);
    if (!match) continue;
    // "Personal care" says more than what one of its words would.
    if (match.index < bestAt || (match.index === bestAt && match[0].length > bestLength)) {
      best = id;
      bestAt = match.index;
      bestLength = match[0].length;
    }
  }
  return best;
}

export function getCategoryIcon(category: { name: string; icon?: string }): CategoryIconId {
  return isCategoryIconId(category.icon) ? category.icon : guessCategoryIcon(category.name);
}
