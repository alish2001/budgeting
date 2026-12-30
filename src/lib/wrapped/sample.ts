import { parseLens, type Lens } from "@/lib/lens";

type Row = [name: string, path: string, low: number, high: number, times: number | "bill", days?: string | number];

/** Two figures for the price, then times a month, or the day a bill comes. Days are favoured weekdays, 0 for Sunday. */
const ROWS: Row[] = [
  ["Maple Court Rentals", "Home/Rent", 1680, 1680, "bill", 1],
  ["City Power", "Home/Utilities", 62, 104, "bill", 12],
  ["Fern Internet", "Home/Utilities", 65, 65, "bill", 9],
  ["Pocket Mobile", "Home/Utilities", 45, 45, "bill", 8],
  ["Green Basket", "Food/Groceries", 48, 112, 4.4, "0"],
  ["Corner Lantern", "Food/Groceries", 6, 24, 5.5],
  ["Harbour Market", "Food/Groceries", 19, 46, 1.9, "6"],
  ["Bluebird Coffee", "Food/Coffee", 4.5, 9.5, 11.6, "22245135"],
  ["Slice Theory", "Food/Eating out", 17, 34, 2.7, "556"],
  ["Noodle Yard", "Food/Eating out", 28, 54, 3.4, "4"],
  ["Taqueria Luz", "Food/Eating out", 21, 44, 1.6],
  ["Olive & Ash", "Food/Eating out", 74, 128, 0.6, "56"],
  ["Metro Pass", "Getting around/Transit", 156, 156, "bill", 2],
  ["Zip Rides", "Getting around/Rides", 10, 27, 4.2, "566"],
  ["Tunewave", "Fun/Subscriptions", 11.99, 11.99, "bill", 20],
  ["Streamly", "Fun/Subscriptions", 16.99, 16.99, "bill", 14],
  ["Lumen Cinema", "Fun/Going out", 15, 36, 1.3, "56"],
  ["The Climbing Barn", "Fun/Hobbies", 22, 22, 3.1, "13"],
  ["Fable Books", "Fun/Hobbies", 14, 41, 1.1],
  ["Everything Store", "Things/Odds and ends", 12, 64, 2.6],
  ["Wool & Co", "Things/Clothes", 48, 132, 0.5],
  ["Corner Pharmacy", "Health/Pharmacy", 9, 28, 1.2],
  ["Whisker Supply", "The cat/Food and litter", 34, 58, 1.1],
];

/** Once or twice each: what makes it a year and not twelve of the same month. */
const MOMENTS: [name: string, path: string, amount: number, ...dates: string[]][] = [
  ["Skyline Air", "Trips/Lisbon", 1284, "2026-05-14"],
  ["Casa do Eléctrico", "Trips/Lisbon", 742.5, "2026-09-05"],
  ["Pastéis da Rua", "Trips/Lisbon", 7.8, "2026-09-06", "2026-09-07", "2026-09-09"],
  ["Tasca Azul", "Trips/Lisbon", 46.2, "2026-09-06"],
  ["Miradouro Kiosk", "Trips/Lisbon", 12.4, "2026-09-07"],
  ["Tram 28 Tickets", "Trips/Lisbon", 9.3, "2026-09-07"],
  ["Livraria Sal", "Trips/Lisbon", 27, "2026-09-08"],
  ["Surf Shack Ericeira", "Trips/Lisbon", 68, "2026-09-09"],
  ["Fado at Nine", "Trips/Lisbon", 54, "2026-09-10"],
  ["Azulejo Studio", "Trips/Lisbon", 88, "2026-09-11"],
  ["Hollow Pines Rail", "Trips/Weekends", 138, "2026-02-13", "2026-10-09"],
  ["Hollow Pines Cabin", "Trips/Weekends", 312, "2026-02-14"],
  ["Lakehouse Rental", "Trips/Weekends", 465, "2026-07-31"],
  ["Paddle & Pine", "Trips/Weekends", 52, "2026-08-01"],
  ["Roadside Peaches", "Trips/Weekends", 14, "2026-08-02"],
  ["Nordhus", "Home/Furnishing", 389, "2026-03-21"],
  ["Lamp & Sons", "Home/Furnishing", 118, "2026-03-28"],
  ["The Plant Shed", "Home/Furnishing", 36.5, "2026-04-18"],
  ["Bright Dental", "Health/Dentist", 165, "2026-04-08", "2026-10-14"],
  ["Clearview Optical", "Health/Glasses", 248, "2026-06-10"],
  ["Dr. Paws", "The cat/Vet", 142, "2026-03-04"],
  ["Feather on a String Co.", "The cat/Toys", 13.5, "2026-12-19"],
  ["The Low Room", "Fun/Going out", 74, "2026-06-27"],
  ["Harvest Sound Festival", "Fun/Going out", 186, "2026-07-11"],
  ["Museum of Small Things", "Fun/Going out", 24, "2026-01-24"],
  ["Pixel Attic", "Fun/Hobbies", 59.99, "2026-11-21"],
  ["Pottery on Fifth", "Fun/Hobbies", 95, "2026-11-07"],
  ["Night Market Stall 12", "Food/Eating out", 16, "2026-06-20"],
  ["Dumpling Hour", "Food/Eating out", 31, "2026-04-25"],
  ["The Long Table", "Food/Eating out", 142, "2026-10-24"],
  ["Pie Saturday", "Food/Eating out", 22, "2026-11-28"],
  ["Gelato Nove", "Food/Eating out", 11.5, "2026-07-18"],
  ["Boot & Buckle", "Things/Clothes", 219, "2026-11-14"],
  ["Paper Lantern Gifts", "Gifts/Presents", 84, "2026-12-05", "2026-12-12"],
  ["Toy Harbour", "Gifts/Presents", 62, "2026-12-13"],
  ["Rosewater Florist", "Gifts/Presents", 48, "2026-05-10"],
  ["Little Oven Cakes", "Gifts/Presents", 39, "2026-08-22"],
];

/** The same every time, so what's said about the year can be checked. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const LAST_DAY = "2026-12-28";
const dateOf = (month: number, day: number) => new Date(Date.UTC(2026, month, day)).toISOString().slice(0, 10);

/** A whole made-up year, for someone who doesn't exist. */
export function createSampleYear(): Lens {
  const random = createRandom(28);
  const purchases: { date: string; label: string; merchant: string; amount: number }[] = [];
  const buy = (merchant: string, date: string, amount: number) => {
    if (date <= LAST_DAY) purchases.push({ merchant, label: merchant, date, amount: Math.round(amount * 100) / 100 });
  };
  for (let month = 0; month < 12; month += 1) {
    const length = new Date(Date.UTC(2026, month + 1, 0)).getUTCDate();
    for (const [name, , low, high, times, days] of ROWS) {
      if (times === "bill") {
        buy(name, dateOf(month, Number(days)), low + random() * (high - low));
        continue;
      }
      const count = Math.floor(times + random());
      for (let index = 0; index < count; index += 1) {
        let day = 1 + Math.floor(((index + random()) / count) * length);
        if (typeof days === "string" && random() < 0.6) {
          const wanted = Number(days[Math.floor(random() * days.length)]);
          const weekday = new Date(Date.UTC(2026, month, day)).getUTCDay();
          day += wanted - weekday;
        }
        const date = dateOf(month, Math.min(length, Math.max(1, day)));
        // In Lisbon that week, so nothing at home but the bills
        const isAway = date >= "2026-09-05" && date <= "2026-09-12";
        const price = low + random() ** 1.4 * (high - low);
        if (!isAway) buy(name, date, price);
      }
    }
  }
  for (const [name, , amount, ...dates] of MOMENTS) dates.forEach((date) => buy(name, date, amount));

  const result = parseLens({
    format: "oversight-spending",
    version: 1,
    angles: [],
    merchants: [...ROWS, ...MOMENTS].map(([name, path]) => ({ name, path: path.split("/") })),
    purchases: purchases.sort((a, b) => a.date.localeCompare(b.date)),
  });
  if ("error" in result) throw new Error(result.error);
  return result.lens;
}
