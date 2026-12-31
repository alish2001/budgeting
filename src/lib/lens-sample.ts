import { localToday } from "@/lib/bank-csv";
import { parseLens, type Lens, type LensMerchant } from "@/lib/lens";

type SampleShop = [name: string, path: string, need: string, rhythm: string, purchases: [day: number, amount: number][]];

const every = (step: number, from: number, amounts: number[]): [number, number][] =>
  amounts.map((amount, index) => [from + index * step, amount]);

/** Two made-up months that just ended, for looking around before there's anything real. */
const SHOPS: SampleShop[] = [
  ["Maple Court Rentals", "Home/Rent", "Need", "Bill", every(31, 1, [1850, 1850])],
  ["City Power", "Home/Utilities", "Need", "Bill", every(31, 6, [72.4, 81.15])],
  ["Fern Internet", "Home/Utilities", "Need", "Bill", every(31, 9, [65, 65])],
  ["Nordhus", "Home/Furnishing", "Want", "One-off", [[17, 249], [44, 38.5], [47, -38.5]]],
  ["Green Basket", "Food/Groceries/Supermarket", "Need", "Habit", every(7, 2, [94.2, 81.75, 102.3, 76.4, 88.1, 97.6, 71.95, 110.4])],
  ["Harbour Market", "Food/Groceries/Specialty", "Want", "Habit", every(19, 11, [34.5, 41.2, 28.75])],
  ["Slice Theory", "Food/Eating out/Pizza", "Want", "Habit", every(12, 5, [24.5, 31, 24.5, 28.25, 36])],
  ["Noodle Yard", "Food/Eating out/Asian", "Want", "Habit", every(16, 8, [42.6, 38.9, 51.2])],
  ["Olive & Ash", "Food/Eating out/Sit-down dinners", "Want", "One-off", [[14, 118.4], [51, 96.75]]],
  ["Dashbite", "Food/Delivery/Weeknights", "Want", "Habit", every(9, 3, [31.2, 27.85, 44.1, 29.9, 38.4, 33.05, 41.75])],
  ["Bluebird Coffee", "Food/Coffee", "Want", "Habit", every(3, 1, [5.25, 5.25, 9.5, 5.25, 6.1, 5.25, 5.25, 10.4, 5.25, 6.1, 5.25, 5.25, 9.5, 5.25, 5.25, 6.1, 5.25, 5.25, 10.4, 5.25])],
  ["Metro Pass", "Getting around/Transit", "Need", "Bill", every(31, 1, [156, 156])],
  ["Zip Rides", "Getting around/Rides", "Want", "Habit", every(8, 4, [14.2, 11.75, 22.4, 9.8, 17.3, 13.1])],
  ["Hollow Pines Rail", "Getting around/Trips", "Want", "One-off", [[36, 138]]],
  ["Lumen Cinema", "Fun/Going out/Films", "Want", "One-off", [[13, 32], [42, 28.5]]],
  ["The Low Room", "Fun/Going out/Concerts", "Want", "One-off", [[27, 74]]],
  ["Streamly", "Fun/Subscriptions/Video", "Want", "Bill", every(31, 12, [16.99, 16.99])],
  ["Tunewave", "Fun/Subscriptions/Music", "Want", "Bill", every(31, 20, [11.99, 11.99])],
  ["Pixel Attic", "Fun/Games", "Want", "One-off", [[33, 59.99]]],
  ["Wool & Co", "Things/Clothes", "Want", "One-off", [[22, 128], [25, -64], [53, 89]]],
  ["Everything Store", "Things/Odds and ends", "Want", "Habit", every(7, 7, [22.4, 61.3, 14.9, 38.2, 19.75, 27.6, 45.1])],
  ["Corner Pharmacy", "Health/Pharmacy", "Need", "Habit", every(17, 10, [18.4, 24.1, 12.75])],
  ["Bright Dental", "Health/Dentist", "Need", "One-off", [[39, 165]]],
  ["Tempo Gym", "Health/Fitness", "Want", "Bill", every(31, 3, [48, 48])],
];

const UNSURE = new Set(["Everything Store", "Nordhus"]);

export function createSampleLens(today = localToday()): Lens {
  const [year, month] = today.split("-").map(Number);
  const merchants: LensMerchant[] = SHOPS.map(([name, path, need, rhythm]) => ({
    name,
    path: path.split("/"),
    tags: { need, rhythm },
    unsure: UNSURE.has(name),
  }));
  const purchases = SHOPS.flatMap(([merchant, , , , bought]) =>
    bought.map(([day, amount]) => ({
      date: new Date(Date.UTC(year, month - 3, day)).toISOString().slice(0, 10),
      label: merchant,
      merchant,
      amount,
    })),
  );
  const result = parseLens({
    format: "oversight-spending",
    version: 1,
    angles: [
      { id: "need", label: "Need or want" },
      { id: "rhythm", label: "Habit or one-off" },
    ],
    merchants,
    purchases,
  });
  if ("error" in result) throw new Error(result.error);
  return result.lens;
}
