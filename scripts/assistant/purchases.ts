import type { SpendingLog, Transaction } from "@/lib/spending";

/** A made-up year of purchases as a bank would send them, for trying the assistant out. No shop here is real money. */

type Shop = [label: string, timesAMonth: number, amount: number, kind: string, need: "Need" | "Want" | "Saving" | null];

export const SHOPS: Shop[] = [
  ["LOBLAWS 1042 TORONTO", 4, 82, "Food", "Need"], ["FARM BOY #38", 2, 47, "Food", "Need"], ["COSTCO WHOLESALE W525", 1, 214, "Food", "Need"],
  ["NO FRILLS 3341", 2, 39, "Food", "Need"], ["TIM HORTONS #0291", 7, 5.4, "Food", "Want"], ["TIM HORTONS #1180", 3, 6.1, "Food", "Want"],
  ["PILOT COFFEE ROASTERS", 4, 7.2, "Food", "Want"], ["SQ *BALZACS COFFEE", 2, 8.9, "Food", "Want"], ["UBER EATS HELP.UBER.COM", 3, 38, "Food", "Want"],
  ["DD *DOORDASH PAI NORTHE", 1.5, 44, "Food", "Want"], ["TST* PIZZERIA LIBRETTO", 1, 63, "Food", "Want"], ["RAMEN ISSHIN", 1, 41, "Food", "Want"],
  ["SQ *BANG BANG ICE CREAM", 0.6, 16, "Food", "Want"], ["LCBO/RAO #0010", 1.4, 46, "Food", "Want"], ["BAR RAVAL", 0.7, 88, "Food", "Want"],
  ["PRESTO AUTL/AUTOLOAD", 3, 20, "Getting around", "Need"], ["UBER CANADA/UBERTRIP", 3, 19, "Getting around", "Want"], ["PETRO-CANADA 04471", 2, 61, "Getting around", "Need"],
  ["IMPARK00120334A", 1.5, 14, "Getting around", "Need"], ["BELAIRDIRECT INS", 1, 168, "Getting around", "Need"], ["CANADIAN TIRE AUTO #88", 0.3, 240, "Getting around", "Need"],
  ["TORONTO HYDRO", 1, 84, "Home", "Need"], ["ENBRIDGE GAS", 1, 71, "Home", "Need"], ["ROGERS *INTERNET", 1, 95, "Home", "Need"], ["FIDO MOBILE", 1, 58, "Home", "Need"],
  ["RENT E-TFR CLAREMONT", 1, 2150, "Home", "Need"], ["IKEA NORTH YORK", 0.4, 176, "Home", "Want"], ["HOME DEPOT #7112", 0.5, 73, "Home", "Need"], ["DOLLARAMA #512", 1.3, 18, "Home", "Need"],
  ["SHOPPERS DRUG MART 08", 1.6, 34, "Health", "Need"], ["REXALL 1423", 0.5, 22, "Health", "Need"], ["GOODLIFE FITNESS", 1, 64, "Health", "Want"], ["DR A PATEL DENTISTRY", 0.25, 185, "Health", "Need"],
  ["JANE PHYSIO CLINIC", 0.6, 110, "Health", "Need"], ["OTHERSHIP SAUNA", 0.8, 55, "Health", "Want"], ["CLEARLY.CA", 0.15, 210, "Health", "Need"],
  ["NETFLIX.COM", 1, 20.99, "Fun", "Want"], ["SPOTIFY P2F9A", 1, 11.99, "Fun", "Want"], ["CRAVE TV", 1, 22, "Fun", "Want"], ["OPENAI *CHATGPT SUBSCR", 1, 27, "Fun", "Want"],
  ["CLAUDE.AI SUBSCRIPTION", 1, 28, "Fun", "Want"], ["STEAMGAMES.COM 4259522", 0.6, 34, "Fun", "Want"], ["CINEPLEX #7402", 0.7, 37, "Fun", "Want"], ["INDIGO 0291", 0.5, 31, "Fun", "Want"],
  ["TICKETMASTER CANADA", 0.3, 164, "Fun", "Want"], ["AMZN MKTP CA*2K4", 4, 36, "Shopping", "Want"], ["UNIQLO EATON", 0.5, 92, "Shopping", "Want"], ["ARITZIA 021", 0.3, 148, "Shopping", "Want"],
  ["APPLE STORE R447", 0.12, 1290, "Shopping", "Want"], ["BEST BUY #944", 0.2, 310, "Shopping", "Want"], ["WINNERS 324", 0.6, 58, "Shopping", "Want"],
  ["AIR CANADA 014215", 0.22, 520, "Travel", "Want"], ["AIRBNB * HM8XQ", 0.2, 430, "Travel", "Want"], ["VIA RAIL CANADA", 0.3, 96, "Travel", "Want"],
  ["CANADAHELPS.ORG", 1, 40, "Giving", "Want"], ["SQ *THE BARBER CO", 0.9, 42, "Personal care", "Need"], ["PAWS WAY VET", 0.2, 230, "Pets", "Need"], ["PET VALU 2210", 1, 52, "Pets", "Need"],
  // Not spending at all, or money kept
  ["PAYMENT - THANK YOU VISA", 1, 1900, "Not spending", null], ["TFR-TO C/C 4520", 1, 640, "Not spending", null], ["INTERAC E-TFR TO SELF TANGERINE", 0.6, 500, "Not spending", null],
  ["WEALTHSIMPLE INVESTMENTS", 1, 600, "Saving", "Saving"],
];

/** The same numbers every time. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

export function createPurchases(today: string, months = 12): SpendingLog {
  const random = createRandom(7);
  const transactions: Transaction[] = [];
  const [year, month] = today.split("-").map(Number);
  for (let back = months - 1; back >= 0; back -= 1) {
    const first = new Date(Date.UTC(year, month - 1 - back, 1));
    const key = first.toISOString().slice(0, 7);
    const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    for (const [label, often, usual] of SHOPS) {
      const isBill = often === 1 && usual > 10;
      const times = Math.floor(often) + (random() < often % 1 ? 1 : 0);
      for (let time = 0; time < times; time += 1) {
        const day = isBill ? 1 + (label.length % 27) : 1 + Math.floor(random() * days);
        const date = `${key}-${String(day).padStart(2, "0")}`;
        const amount = Math.round(usual * (isBill ? 1 : 0.6 + random() * 0.8) * 100) / 100;
        if (date <= today) transactions.push({ id: `made-up-${transactions.length}`, date, label, amount });
      }
    }
  }
  return { transactions, rules: {}, names: {} };
}

if (import.meta.main) console.log(JSON.stringify(createPurchases(new Date().toISOString().slice(0, 10))));
